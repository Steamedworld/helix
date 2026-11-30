import type { FastifyInstance } from 'fastify'
import { eq, and } from 'drizzle-orm'
import { libraries, mediaItems, mediaVersions, mediaFiles, libraryPermissions, users } from '../db/schema'
import { ok, err } from '../lib/response'
import { scanLibrary } from '../services/scanner'
import {
  beginScan, endScan, getScanProgress, getLastScan, requestScanCancel,
  ScanAlreadyRunningError, ScanCancelledError,
} from '../services/library/scanProgress'
import { ensureSearchIndex } from '../services/library/searchIndex'
import type { DrizzleDB } from '../db/client'
import type { LibraryKind } from '@helix/shared'
import { count } from 'drizzle-orm'
import { makeRequireAdmin, makeRequireAuth } from '../middleware/auth'
import { enrichmentQueue } from '../services/enrichmentQueue'
import { canViewLibrary, filterLibrariesForUser } from '../lib/permissions'
import { recordTombstone, recordTombstones } from '../services/federation/tombstones'

/** Ordinary viewers never learn where media lives on the server's disk. */
function redactLibrary<T extends { root_path: string }>(lib: T, role: 'admin' | 'user'): T {
  return role === 'admin' ? lib : { ...lib, root_path: '' }
}

export async function libraryRoutes(
  app: FastifyInstance,
  opts: { db: DrizzleDB; localNodeId: string }
) {
  const { db, localNodeId } = opts
  const requireAdmin = makeRequireAdmin(db)
  const requireAuth = makeRequireAuth(db)

  // GET /libraries
  app.get('/', { preHandler: requireAuth }, async (req) => {
    const user = req.user!
    const rows = await filterLibrariesForUser(user, db)
    return ok(rows.map((l) => redactLibrary(l, user.role)))
  })

  // POST /libraries
  app.post<{
    Body: { name: string; kind: LibraryKind; root_path: string }
  }>('/', { preHandler: requireAdmin }, async (req, reply) => {
    const { name, kind, root_path } = req.body
    if (!name || !kind || !root_path) {
      reply.status(400)
      return err('name, kind, and root_path are required')
    }
    const now = new Date().toISOString()
    const id = crypto.randomUUID()
    await db.insert(libraries).values({
      id,
      node_id: localNodeId,
      name,
      kind,
      root_path,
      scan_status: 'idle',
      created_at: now,
      updated_at: now,
    })
    const [created] = await db.select().from(libraries).where(eq(libraries.id, id))
    reply.status(201)
    return ok(created)
  })

  // GET /libraries/:id
  app.get<{ Params: { id: string } }>('/:id', { preHandler: requireAuth }, async (req, reply) => {
    const user = req.user!
    const [lib] = await db.select().from(libraries).where(eq(libraries.id, req.params.id))
    if (!lib) {
      reply.status(404)
      return err('Library not found')
    }
    if (!await canViewLibrary(user, lib.id, db)) {
      reply.status(404)
      return err('Library not found')
    }
    return ok(redactLibrary(lib, user.role))
  })

  // PUT /libraries/:id
  app.put<{
    Params: { id: string }
    Body: Partial<{ name: string; kind: LibraryKind; root_path: string }>
  }>('/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const [existing] = await db.select().from(libraries).where(eq(libraries.id, req.params.id))
    if (!existing) {
      reply.status(404)
      return err('Library not found')
    }
    const now = new Date().toISOString()
    await db
      .update(libraries)
      .set({ ...req.body, updated_at: now })
      .where(eq(libraries.id, req.params.id))
    const [updated] = await db.select().from(libraries).where(eq(libraries.id, req.params.id))
    return ok(updated)
  })

  // DELETE /libraries/:id
  app.delete<{ Params: { id: string } }>('/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const [existing] = await db.select().from(libraries).where(eq(libraries.id, req.params.id))
    if (!existing) {
      reply.status(404)
      return err('Library not found')
    }

    // Tombstone: collect IDs before deletion so FK cascades don't erase them
    // Only tombstone if this is a local library (node_id === localNodeId)
    if (existing.node_id === localNodeId) {
      const itemRows = await db
        .select({ id: mediaItems.id })
        .from(mediaItems)
        .where(eq(mediaItems.library_id, existing.id))
      const itemIds = itemRows.map((r) => r.id)

      const versionIds: string[] = []
      const fileIds: string[] = []
      if (itemIds.length > 0) {
        // Collect all version and file IDs across all items
        for (const itemId of itemIds) {
          const vv = await db
            .select({ id: mediaVersions.id })
            .from(mediaVersions)
            .where(eq(mediaVersions.media_item_id, itemId))
          versionIds.push(...vv.map((v) => v.id))
          const ff = await db
            .select({ id: mediaFiles.id })
            .from(mediaFiles)
            .where(eq(mediaFiles.media_item_id, itemId))
          fileIds.push(...ff.map((f) => f.id))
        }
      }

      // Record tombstones before deletion (outermost entity last for cascades,
      // but we record all before any delete so nothing is missed)
      await recordTombstone(db, localNodeId, 'library', existing.id, 'unknown', existing.id)
      await recordTombstones(db, localNodeId, 'media_item', itemIds, 'unknown', existing.id)
      await recordTombstones(db, localNodeId, 'media_version', versionIds, 'unknown', existing.id)
      await recordTombstones(db, localNodeId, 'media_file', fileIds, 'unknown', existing.id)
    }

    await db.delete(libraries).where(eq(libraries.id, req.params.id))
    return ok({ deleted: true })
  })

  // POST /libraries/:id/scan
  app.post<{ Params: { id: string } }>('/:id/scan', { preHandler: requireAdmin }, async (req, reply) => {
    const [lib] = await db.select().from(libraries).where(eq(libraries.id, req.params.id))
    if (!lib) {
      reply.status(404)
      return err('Library not found')
    }

    if (lib.node_id !== localNodeId) {
      reply.status(409)
      return err('Only libraries on this Home can be scanned')
    }

    let progress
    try {
      progress = beginScan(lib.id)
    } catch (e) {
      if (e instanceof ScanAlreadyRunningError) {
        reply.status(409)
        return err('A scan is already running for this library')
      }
      throw e
    }

    const now = new Date().toISOString()
    await db
      .update(libraries)
      .set({ scan_status: 'scanning', updated_at: now })
      .where(eq(libraries.id, lib.id))

    const libraryForScan = { ...lib, scan_status: 'scanning' as const }
    const scanProgress = progress
    scanLibrary(libraryForScan, localNodeId, db, scanProgress)
      .then(async () => {
        endScan(scanProgress, 'completed')
        const done = new Date().toISOString()
        await db
          .update(libraries)
          .set({ scan_status: 'idle', updated_at: done })
          .where(eq(libraries.id, lib.id))
        enrichmentQueue.enqueueLibraryItems(db, lib.id).catch(() => {})
      })
      .catch(async (e) => {
        const cancelled = e instanceof ScanCancelledError
        endScan(scanProgress, cancelled ? 'cancelled' : 'failed', cancelled ? undefined : 'scan_failed')
        // Work done before a cancel is kept; make sure search reflects it.
        ensureSearchIndex(db)
        const done = new Date().toISOString()
        await db
          .update(libraries)
          .set({ scan_status: cancelled ? 'idle' : 'error', updated_at: done })
          .where(eq(libraries.id, lib.id))
      })

    return ok({ started: true })
  })

  // GET /libraries/:id/scan-status
  app.get<{ Params: { id: string } }>('/:id/scan-status', { preHandler: requireAuth }, async (req, reply) => {
    const user = req.user!
    const [lib] = await db.select().from(libraries).where(eq(libraries.id, req.params.id))
    if (!lib) {
      reply.status(404)
      return err('Library not found')
    }
    if (!await canViewLibrary(user, lib.id, db)) {
      reply.status(404)
      return err('Library not found')
    }
    const [{ item_count }] = await db
      .select({ item_count: count() })
      .from(mediaItems)
      .where(eq(mediaItems.library_id, lib.id))

    const running = getScanProgress(lib.id)
    const last = getLastScan(lib.id)
    return ok({
      scan_status: lib.scan_status,
      item_count,
      progress: running
        ? {
            phase: running.phase, startedAt: running.startedAt, totalFiles: running.totalFiles,
            processedFiles: running.processedFiles, added: running.added, updated: running.updated,
            skipped: running.skipped, missing: running.missing, cancelRequested: running.cancelRequested,
          }
        : null,
      lastScan: last
        ? { outcome: last.outcome, startedAt: last.startedAt, finishedAt: last.finishedAt, added: last.added, updated: last.updated, skipped: last.skipped, missing: last.missing }
        : null,
    })
  })

  // POST /libraries/:id/scan/cancel — stop a running scan at the next file boundary
  app.post<{ Params: { id: string } }>('/:id/scan/cancel', { preHandler: requireAdmin }, async (req, reply) => {
    if (!requestScanCancel(req.params.id)) {
      reply.status(409)
      return err('No scan is running for this library')
    }
    return ok({ cancelling: true })
  })

  // ─── Library permission management (admin only) ─────────────────────────────

  // GET /libraries/:id/permissions — list all user permissions for a library
  app.get<{ Params: { id: string } }>('/:id/permissions', { preHandler: requireAdmin }, async (req, reply) => {
    const [lib] = await db.select().from(libraries).where(eq(libraries.id, req.params.id))
    if (!lib) {
      reply.status(404)
      return err('Library not found')
    }

    const perms = await db
      .select({
        id: libraryPermissions.id,
        library_id: libraryPermissions.library_id,
        user_id: libraryPermissions.user_id,
        can_view: libraryPermissions.can_view,
        can_play: libraryPermissions.can_play,
        can_download: libraryPermissions.can_download,
        created_at: libraryPermissions.created_at,
        updated_at: libraryPermissions.updated_at,
        username: users.username,
        display_name: users.display_name,
      })
      .from(libraryPermissions)
      .innerJoin(users, eq(libraryPermissions.user_id, users.id))
      .where(eq(libraryPermissions.library_id, req.params.id))

    return ok(perms)
  })

  // PUT /libraries/:id/permissions/:userId — set or update permissions for a user
  app.put<{
    Params: { id: string; userId: string }
    Body: { can_view?: boolean; can_play?: boolean; can_download?: boolean }
  }>('/:id/permissions/:userId', { preHandler: requireAdmin }, async (req, reply) => {
    const { id: libraryId, userId } = req.params
    const { can_view = true, can_play = true } = req.body ?? {}
    // Offline copies are never implied by playback: omitted = keep the current value (new grants: off).
    const wantDownload = typeof req.body?.can_download === 'boolean' ? req.body.can_download : undefined

    const [lib] = await db.select().from(libraries).where(eq(libraries.id, libraryId))
    if (!lib) {
      reply.status(404)
      return err('Library not found')
    }

    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1)
    if (!user) {
      reply.status(404)
      return err('User not found')
    }

    if (user.role === 'admin') {
      reply.status(400)
      return err('Admin users always have full access — no permission grant needed')
    }

    const [existing] = await db
      .select()
      .from(libraryPermissions)
      .where(and(eq(libraryPermissions.library_id, libraryId), eq(libraryPermissions.user_id, userId)))
      .limit(1)

    const now = new Date().toISOString()

    if (existing) {
      await db
        .update(libraryPermissions)
        .set({ can_view, can_play, ...(wantDownload === undefined ? {} : { can_download: wantDownload }), updated_at: now })
        .where(eq(libraryPermissions.id, existing.id))
    } else {
      await db.insert(libraryPermissions).values({
        id: crypto.randomUUID(),
        library_id: libraryId,
        user_id: userId,
        can_view,
        can_play,
        can_download: wantDownload ?? false,
        created_at: now,
        updated_at: now,
      })
    }

    const [perm] = await db
      .select()
      .from(libraryPermissions)
      .where(and(eq(libraryPermissions.library_id, libraryId), eq(libraryPermissions.user_id, userId)))
      .limit(1)

    return ok(perm)
  })

  // DELETE /libraries/:id/permissions/:userId — remove permissions for a user
  app.delete<{ Params: { id: string; userId: string } }>(
    '/:id/permissions/:userId',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { id: libraryId, userId } = req.params

      const [existing] = await db
        .select()
        .from(libraryPermissions)
        .where(and(eq(libraryPermissions.library_id, libraryId), eq(libraryPermissions.user_id, userId)))
        .limit(1)

      if (!existing) {
        reply.status(404)
        return err('Permission not found')
      }

      await db.delete(libraryPermissions).where(eq(libraryPermissions.id, existing.id))
      return ok({ deleted: true })
    }
  )
}
