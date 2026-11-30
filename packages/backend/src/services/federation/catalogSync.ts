import { logger } from '../../lib/logger'
import type { DrizzleDB } from '../../db/client'
import { libraries, mediaItems, mediaVersions, mediaFiles } from '../../db/schema'
import { eq, and } from 'drizzle-orm'
import { decryptApiKey } from '../integrations/encryption'
import { reindexMediaItems, ensureSearchIndex } from '../library/searchIndex'

// ─── Tombstone wire-format type ───────────────────────────────────────────────

export interface FederationTombstone {
  entityType: 'library' | 'media_item' | 'media_version' | 'media_file'
  entityId: string
  deletedAt: string
  reason?: string
}

// ─── Wire-format types ────────────────────────────────────────────────────────

export interface FederationCatalogLibrary {
  id: string
  name: string
  kind: string
  itemCount: number
}

export interface FederationCatalogItem {
  id: string
  library_id: string
  parent_id: string | null
  kind: string
  title: string
  sort_title: string | null
  year: number | null
  overview: string | null
  has_poster: boolean
  has_backdrop: boolean
  original_title: string | null
  release_date: string | null
  content_rating: string | null
  runtime_seconds: number | null
  season_number: number | null
  episode_number: number | null
  episode_title: string | null
  absolute_episode_number: number | null
  metadata_status: string
  external_tmdb_id: string | null
  external_tvdb_id: string | null
  updated_at: string
}

export interface FederationCatalogVersion {
  id: string
  media_item_id: string
  label: string | null
  quality_label: string | null
  resolution_width: number | null
  resolution_height: number | null
  video_codec: string | null
  audio_codec: string | null
  container: string | null
  duration_seconds: number | null
}

export interface FederationCatalogFile {
  id: string
  media_item_id: string
  media_version_id: string
  filename: string
  extension: string
  size_bytes: number | null
}

export interface FederationCatalogData {
  nodeId: string
  nodeName: string
  exportedAt: number
  /** Present when the response was produced with a ?since filter */
  incremental?: boolean
  /** The ISO8601 since timestamp used to produce this incremental response */
  since?: string
  libraries: FederationCatalogLibrary[]
  items: FederationCatalogItem[]
  versions: FederationCatalogVersion[]
  files: FederationCatalogFile[]
  /** Count of distinct version rows included (informational) */
  versionsSynced?: number
  /** Count of distinct file rows included (informational) */
  filesSynced?: number
  /**
   * Tombstone records for entities deleted since `since`.
   * Present in incremental responses; empty array or absent in full syncs.
   * Never contains file paths or secrets — only opaque entity IDs.
   */
  tombstones?: FederationTombstone[]
  /**
   * Present when the source Home scopes this relationship. `libraryIds` is the complete,
   * authoritative list of libraries this Home may currently hold; anything else imported from
   * the source is unauthorised and is removed on import.
   */
  scope?: { mode: 'scoped'; libraryIds: string[] }
}

// ─── Fetch ────────────────────────────────────────────────────────────────────

export async function fetchRemoteCatalog(
  baseUrl: string,
  rawToken: string,
  sinceIso?: string
): Promise<FederationCatalogData> {
  const url = sinceIso
    ? `${baseUrl}/api/v1/federation/catalog?since=${encodeURIComponent(sinceIso)}`
    : `${baseUrl}/api/v1/federation/catalog`

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${rawToken}` },
    signal: AbortSignal.timeout(30000),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Remote catalog fetch failed: HTTP ${res.status} ${text}`)
  }
  const json = (await res.json()) as { ok: boolean; data: FederationCatalogData; error?: string }
  if (!json.ok) throw new Error(json.error ?? 'Remote catalog error')
  return json.data
}

// ─── Import ───────────────────────────────────────────────────────────────────

export async function importCatalog(
  nodeId: string,
  catalog: FederationCatalogData,
  db: DrizzleDB
): Promise<{
  librariesSynced: number
  itemsSynced: number
  versionsSynced: number
  filesSynced: number
  tombstonesApplied: number
  librariesRemoved: number
  itemsRemoved: number
  versionsRemoved: number
  filesRemoved: number
}> {
  const now = new Date().toISOString()
  const remoteRootPath = `remote://${nodeId}`

  // Build item→library map for file upsert
  const itemLibraryMap = new Map(catalog.items.map((i) => [i.id, i.library_id]))

  // Upsert libraries
  for (const lib of catalog.libraries) {
    await db
      .insert(libraries)
      .values({
        id: lib.id,
        node_id: nodeId,
        name: lib.name,
        kind: lib.kind as (typeof libraries.$inferInsert)['kind'],
        root_path: remoteRootPath,
        scan_status: 'idle',
        created_at: now,
        updated_at: now,
      })
      .onConflictDoUpdate({
        target: libraries.id,
        set: { name: lib.name, updated_at: now },
      })
  }

  // Upsert media items
  for (const item of catalog.items) {
    await db
      .insert(mediaItems)
      .values({
        id: item.id,
        library_id: item.library_id,
        parent_id: item.parent_id,
        kind: item.kind as (typeof mediaItems.$inferInsert)['kind'],
        title: item.title,
        sort_title: item.sort_title,
        year: item.year,
        overview: item.overview,
        poster_path: item.has_poster ? `remote-artwork://${nodeId}` : null,
        backdrop_path: item.has_backdrop ? `remote-artwork://${nodeId}` : null,
        original_title: item.original_title,
        release_date: item.release_date,
        content_rating: item.content_rating,
        runtime_seconds: item.runtime_seconds,
        season_number: item.season_number,
        episode_number: item.episode_number,
        episode_title: item.episode_title,
        absolute_episode_number: item.absolute_episode_number,
        metadata_status: item.metadata_status as (typeof mediaItems.$inferInsert)['metadata_status'],
        metadata_source: 'federation',
        metadata_updated_at: Date.now(),
        external_tmdb_id: item.external_tmdb_id,
        external_tvdb_id: item.external_tvdb_id,
        external_musicbrainz_id: null,
        created_at: item.updated_at,
        updated_at: item.updated_at,
      })
      .onConflictDoUpdate({
        target: mediaItems.id,
        set: {
          title: item.title,
          sort_title: item.sort_title,
          year: item.year,
          overview: item.overview,
          poster_path: item.has_poster ? `remote-artwork://${nodeId}` : null,
          backdrop_path: item.has_backdrop ? `remote-artwork://${nodeId}` : null,
          updated_at: item.updated_at,
        },
      })
  }

  // Upsert versions
  for (const version of catalog.versions) {
    await db
      .insert(mediaVersions)
      .values({
        id: version.id,
        media_item_id: version.media_item_id,
        label: version.label,
        quality_label: version.quality_label,
        resolution_width: version.resolution_width,
        resolution_height: version.resolution_height,
        video_codec: version.video_codec,
        audio_codec: version.audio_codec,
        container: version.container,
        duration_seconds: version.duration_seconds,
        created_at: now,
        updated_at: now,
      })
      .onConflictDoUpdate({
        target: mediaVersions.id,
        set: {
          quality_label: version.quality_label,
          resolution_width: version.resolution_width,
          resolution_height: version.resolution_height,
          video_codec: version.video_codec,
          audio_codec: version.audio_codec,
          container: version.container,
          duration_seconds: version.duration_seconds,
          updated_at: now,
        },
      })
  }

  // Upsert files with sentinel paths
  const fallbackLibraryId = catalog.libraries[0]?.id ?? ''
  for (const file of catalog.files) {
    const sentinelPath = `remote://${nodeId}/${file.id}`
    const libraryId = itemLibraryMap.get(file.media_item_id) ?? fallbackLibraryId
    await db
      .insert(mediaFiles)
      .values({
        id: file.id,
        node_id: nodeId,
        library_id: libraryId,
        media_item_id: file.media_item_id,
        media_version_id: file.media_version_id,
        path: sentinelPath,
        filename: file.filename,
        extension: file.extension,
        size_bytes: file.size_bytes,
        file_hash: null,
        missing_at: null,
        discovered_at: now,
        updated_at: now,
      })
      .onConflictDoUpdate({
        target: mediaFiles.id,
        set: {
          filename: file.filename,
          size_bytes: file.size_bytes,
          updated_at: now,
        },
      })
  }

  // ─── Apply tombstones ──────────────────────────────────────────────────────
  // Safety: every delete is scoped to nodeId — never touch rows owned by another node.
  // Pattern: pre-check ownership with a SELECT, then delete.

  let tombstonesApplied = 0
  let librariesRemoved = 0
  let itemsRemoved = 0
  let versionsRemoved = 0
  let filesRemoved = 0

  for (const tombstone of catalog.tombstones ?? []) {
    const { entityType, entityId } = tombstone
    try {
      switch (entityType) {
        case 'media_file': {
          // media_files has node_id — direct ownership check
          const deleted = await db
            .delete(mediaFiles)
            .where(and(eq(mediaFiles.id, entityId), eq(mediaFiles.node_id, nodeId)))
            .returning({ id: mediaFiles.id })
          if (deleted.length > 0) {
            tombstonesApplied++
            filesRemoved += deleted.length
          }
          break
        }
        case 'media_version': {
          // Ownership: check version's item lives in a library owned by nodeId
          const owned = await db
            .select({ id: mediaVersions.id })
            .from(mediaVersions)
            .innerJoin(mediaItems, eq(mediaVersions.media_item_id, mediaItems.id))
            .innerJoin(libraries, eq(mediaItems.library_id, libraries.id))
            .where(and(eq(mediaVersions.id, entityId), eq(libraries.node_id, nodeId)))
            .limit(1)
          if (owned.length === 0) break

          // Delete files for this version scoped to nodeId
          const df = await db
            .delete(mediaFiles)
            .where(and(eq(mediaFiles.media_version_id, entityId), eq(mediaFiles.node_id, nodeId)))
            .returning({ id: mediaFiles.id })
          filesRemoved += df.length

          // Delete the version
          await db.delete(mediaVersions).where(eq(mediaVersions.id, entityId))
          versionsRemoved++
          tombstonesApplied++
          break
        }
        case 'media_item': {
          // Ownership: item's library must be owned by nodeId
          const owned = await db
            .select({ id: mediaItems.id })
            .from(mediaItems)
            .innerJoin(libraries, eq(mediaItems.library_id, libraries.id))
            .where(and(eq(mediaItems.id, entityId), eq(libraries.node_id, nodeId)))
            .limit(1)
          if (owned.length === 0) break

          // Delete files for this item scoped to nodeId
          const df = await db
            .delete(mediaFiles)
            .where(and(eq(mediaFiles.media_item_id, entityId), eq(mediaFiles.node_id, nodeId)))
            .returning({ id: mediaFiles.id })
          filesRemoved += df.length

          // Collect version IDs for counting (versions don't have node_id directly)
          const vRows = await db
            .select({ id: mediaVersions.id })
            .from(mediaVersions)
            .where(eq(mediaVersions.media_item_id, entityId))
          versionsRemoved += vRows.length
          // Delete versions (mediaItems FK cascade will also remove them, but explicit is safer)
          if (vRows.length > 0) {
            await db.delete(mediaVersions).where(eq(mediaVersions.media_item_id, entityId))
          }

          // Delete the item
          await db.delete(mediaItems).where(eq(mediaItems.id, entityId))
          itemsRemoved++
          tombstonesApplied++
          break
        }
        case 'library': {
          // Verify ownership before deleting
          const [libRow] = await db
            .select({ id: libraries.id })
            .from(libraries)
            .where(and(eq(libraries.id, entityId), eq(libraries.node_id, nodeId)))
          if (!libRow) break

          // Delete files for this library scoped to nodeId
          const df = await db
            .delete(mediaFiles)
            .where(and(eq(mediaFiles.library_id, entityId), eq(mediaFiles.node_id, nodeId)))
            .returning({ id: mediaFiles.id })
          filesRemoved += df.length

          // Count items before cascade
          const itemRows = await db
            .select({ id: mediaItems.id })
            .from(mediaItems)
            .where(eq(mediaItems.library_id, entityId))
          itemsRemoved += itemRows.length

          // Delete items (FK cascade removes their versions and remaining files)
          await db.delete(mediaItems).where(eq(mediaItems.library_id, entityId))

          // Delete the library
          await db.delete(libraries).where(and(eq(libraries.id, entityId), eq(libraries.node_id, nodeId)))
          librariesRemoved++
          tombstonesApplied++
          break
        }
      }
    } catch {
      // Tombstone already reflected (row already gone) — idempotent, continue
    }
  }

  // ─── Scope reconciliation (source-controlled sharing) ──────────────────────
  // A scoped source states exactly which libraries this Home may hold. Anything imported from
  // that source outside the list is no longer authorised: remove it (libraries, items, versions,
  // files). Search, source alternatives and recommendations are all derived from these rows, so
  // they follow. Artwork for remote items is proxied, never stored here, so nothing else persists.
  // Original media files on any Home are never touched; only this Home's imported catalog rows.
  if (catalog.scope?.mode === 'scoped') {
    const allowed = new Set(catalog.scope.libraryIds)
    const mine = await db.select({ id: libraries.id }).from(libraries).where(eq(libraries.node_id, nodeId))
    for (const lib of mine) {
      if (allowed.has(lib.id)) continue
      const df = await db.delete(mediaFiles).where(and(eq(mediaFiles.library_id, lib.id), eq(mediaFiles.node_id, nodeId))).returning({ id: mediaFiles.id })
      filesRemoved += df.length
      const itemRows = await db.select({ id: mediaItems.id }).from(mediaItems).where(eq(mediaItems.library_id, lib.id))
      itemsRemoved += itemRows.length
      for (const it of itemRows) {
        const vv = await db.delete(mediaVersions).where(eq(mediaVersions.media_item_id, it.id)).returning({ id: mediaVersions.id })
        versionsRemoved += vv.length
      }
      await db.delete(mediaItems).where(eq(mediaItems.library_id, lib.id))
      await db.delete(libraries).where(and(eq(libraries.id, lib.id), eq(libraries.node_id, nodeId)))
      librariesRemoved++
    }
    // A full scoped response is the complete set for the libraries it names: drop items the
    // source no longer lists (removed from an authorised library without a surviving tombstone).
    if (!catalog.incremental) {
      const listed = new Set(catalog.items.map((i) => i.id))
      for (const libId of allowed) {
        const existing = await db.select({ id: mediaItems.id }).from(mediaItems).where(eq(mediaItems.library_id, libId))
        const stale = existing.filter((i) => !listed.has(i.id)).map((i) => i.id)
        for (const id of stale) {
          const df = await db.delete(mediaFiles).where(and(eq(mediaFiles.media_item_id, id), eq(mediaFiles.node_id, nodeId))).returning({ id: mediaFiles.id })
          filesRemoved += df.length
          const vv = await db.delete(mediaVersions).where(eq(mediaVersions.media_item_id, id)).returning({ id: mediaVersions.id })
          versionsRemoved += vv.length
          await db.delete(mediaItems).where(eq(mediaItems.id, id))
          itemsRemoved++
        }
      }
    }
  }

  // Keep library search in step with the Trusted Home's catalog (never throws).
  reindexMediaItems(db, catalog.items.map((i) => i.id))
  if (itemsRemoved > 0 || librariesRemoved > 0) ensureSearchIndex(db)

  return {
    librariesSynced: catalog.libraries.length,
    itemsSynced: catalog.items.length,
    versionsSynced: catalog.versions.length,
    filesSynced: catalog.files.length,
    tombstonesApplied,
    librariesRemoved,
    itemsRemoved,
    versionsRemoved,
    filesRemoved,
  }
}

// ─── Sync entry point ─────────────────────────────────────────────────────────

export interface SyncRemoteNodeResult {
  fullSync: boolean
  incremental: boolean
  sinceUsed: string | null
  itemsSynced: number
  versionsSynced: number
  filesSynced: number
  librariesSynced: number
  fallbackUsed: boolean
  /** Reason for falling back to full sync (absent when no fallback occurred) */
  fallbackReason?: 'tombstone_retention_exceeded' | 'remote_no_since_support' | 'no_last_sync' | string
  /** Retention window used during this sync decision */
  tombstoneRetentionDays: number
  /** The ?since ISO string that was (or would have been) sent, if applicable */
  incrementalSince?: string | null
  tombstonesApplied: number
  librariesRemoved: number
  itemsRemoved: number
  versionsRemoved: number
  filesRemoved: number
}

/**
 * Sync a remote node's catalog.
 *
 * Decision logic:
 *   - If force=true → full sync (no ?since)
 *   - If lastSyncAt is null → full sync, fallbackReason = 'no_last_sync'
 *   - If lastSyncAt < (now - tombstoneRetentionDays) → full sync,
 *       fallbackUsed = true, fallbackReason = 'tombstone_retention_exceeded'
 *       (tombstones for that period may have been pruned; incremental would miss deletions)
 *   - Otherwise → incremental sync with ?since=<lastSyncAt as ISO>
 *       - If remote returns 400 (does not support ?since) → fall back to full sync,
 *         fallbackUsed = true, fallbackReason = 'remote_no_since_support'
 *       - Any other error → propagate (do NOT silently fall back)
 *
 * Incremental sync upserts only returned items — does NOT delete absent items.
 * A full sync reconciles stale/deleted records.
 */
export async function syncRemoteNode(
  nodeId: string,
  baseUrl: string,
  apiTokenEncrypted: string,
  dataDir: string,
  db: DrizzleDB,
  opts?: { lastSyncAt?: number | null; force?: boolean; tombstoneRetentionDays?: number }
): Promise<SyncRemoteNodeResult> {
  const rawToken = decryptApiKey(apiTokenEncrypted, dataDir)
  const { lastSyncAt, force } = opts ?? {}
  const tombstoneRetentionDays = opts?.tombstoneRetentionDays ?? 90

  // Compute retention cutoff (epoch ms)
  const retentionCutoffMs = Date.now() - tombstoneRetentionDays * 24 * 60 * 60 * 1000

  let fallbackUsed = false
  let fallbackReason: SyncRemoteNodeResult['fallbackReason'] | undefined = undefined
  let incrementalSince: string | null | undefined = undefined

  // Determine sync mode
  let attemptIncremental: boolean
  let sinceIso: string | undefined

  if (force) {
    // Explicit full sync request
    attemptIncremental = false
  } else if (lastSyncAt == null) {
    // No previous sync — full sync, note reason
    attemptIncremental = false
    fallbackReason = 'no_last_sync'
  } else if (lastSyncAt < retentionCutoffMs) {
    // last_sync_at is older than the retention window — tombstones may have been pruned;
    // must use full sync to avoid silently missing deletions
    attemptIncremental = false
    fallbackUsed = true
    fallbackReason = 'tombstone_retention_exceeded'
    incrementalSince = new Date(lastSyncAt).toISOString()
  } else {
    // Within retention window — attempt incremental
    attemptIncremental = true
    sinceIso = new Date(lastSyncAt).toISOString()
    incrementalSince = sinceIso
  }

  let catalog: FederationCatalogData

  if (attemptIncremental) {
    // Try incremental first
    let incRes: Response | null = null
    // Network-level failures propagate to the caller (no local handling here).
    const url = `${baseUrl}/api/v1/federation/catalog?since=${encodeURIComponent(sinceIso!)}`
    incRes = await fetch(url, {
      headers: { Authorization: `Bearer ${rawToken}` },
      signal: AbortSignal.timeout(30000),
    })

    if (incRes.status === 400) {
      // Remote does not support ?since — fall back to full sync
      logger.warn({ nodeId }, '[catalogSync] remote returned 400 for ?since — falling back to full sync')
      fallbackUsed = true
      fallbackReason = 'remote_no_since_support'
      catalog = await fetchRemoteCatalog(baseUrl, rawToken)
    } else if (!incRes.ok) {
      const text = await incRes.text().catch(() => '')
      throw new Error(`Remote catalog fetch failed: HTTP ${incRes.status} ${text}`)
    } else {
      const json = (await incRes.json()) as { ok: boolean; data: FederationCatalogData; error?: string }
      if (!json.ok) throw new Error(json.error ?? 'Remote catalog error')
      catalog = json.data
    }
  } else {
    // Full sync
    catalog = await fetchRemoteCatalog(baseUrl, rawToken)
  }

  // A newly granted library must arrive in full. If the source's authoritative scope names a
  // library this Home has not imported, an incremental response cannot be trusted to contain it
  // (clock skew, or a re-grant after removal), so fetch the complete catalog instead.
  let scopeRefetched = false
  if (attemptIncremental && catalog.scope?.mode === 'scoped') {
    const have = new Set((await db.select({ id: libraries.id }).from(libraries).where(eq(libraries.node_id, nodeId))).map((l) => l.id))
    if (catalog.scope.libraryIds.some((id) => !have.has(id))) {
      const incremental = catalog
      catalog = await fetchRemoteCatalog(baseUrl, rawToken)
      // Deletions announced in the incremental response still apply.
      catalog.tombstones = [...(catalog.tombstones ?? []), ...(incremental.tombstones ?? [])]
      scopeRefetched = true
    }
  }

  const importResult = await importCatalog(nodeId, catalog, db)

  const isIncremental = (attemptIncremental && !fallbackUsed && !scopeRefetched)

  return {
    fullSync: !isIncremental,
    incremental: isIncremental,
    sinceUsed: isIncremental ? (sinceIso ?? null) : null,
    itemsSynced: importResult.itemsSynced,
    versionsSynced: importResult.versionsSynced,
    filesSynced: importResult.filesSynced,
    librariesSynced: importResult.librariesSynced,
    fallbackUsed,
    ...(fallbackReason !== undefined ? { fallbackReason } : {}),
    tombstoneRetentionDays,
    incrementalSince,
    tombstonesApplied: importResult.tombstonesApplied,
    librariesRemoved: importResult.librariesRemoved,
    itemsRemoved: importResult.itemsRemoved,
    versionsRemoved: importResult.versionsRemoved,
    filesRemoved: importResult.filesRemoved,
  }
}

// ─── Incremental safety helper ────────────────────────────────────────────────

/**
 * Computes whether an incremental sync is safe to use right now for a given node,
 * using the same cutoff logic as `syncRemoteNode`.
 *
 * Logic mirrors exactly:
 *   - lastSyncAt == null → no_last_sync (full)
 *   - lastSyncAt < (now - tombstoneRetentionDays * 24h) → tombstone_retention_exceeded (full)
 *   - otherwise → within_retention (incremental)
 */
export function computeSyncSafetyEstimate(
  lastSyncAt: string | null,
  tombstoneRetentionDays: number,
  now = new Date()
): {
  incrementalSafeNow: boolean
  nextSyncModeEstimate: 'full' | 'incremental'
  nextSyncReason: 'no_last_sync' | 'tombstone_retention_exceeded' | 'within_retention'
} {
  if (lastSyncAt == null) {
    return {
      incrementalSafeNow: false,
      nextSyncModeEstimate: 'full',
      nextSyncReason: 'no_last_sync',
    }
  }

  const lastSyncMs = new Date(lastSyncAt).getTime()
  const retentionCutoffMs = now.getTime() - tombstoneRetentionDays * 24 * 60 * 60 * 1000

  if (lastSyncMs < retentionCutoffMs) {
    return {
      incrementalSafeNow: false,
      nextSyncModeEstimate: 'full',
      nextSyncReason: 'tombstone_retention_exceeded',
    }
  }

  return {
    incrementalSafeNow: true,
    nextSyncModeEstimate: 'incremental',
    nextSyncReason: 'within_retention',
  }
}

// ─── Backward-compat stubs ────────────────────────────────────────────────────

export async function pushCatalogUpdate(_items: unknown[]): Promise<void> {}
export async function pullCatalogUpdates(_nodeId: string): Promise<unknown[]> {
  return []
}
