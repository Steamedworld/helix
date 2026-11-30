import type { FastifyInstance } from 'fastify'
import { eq } from 'drizzle-orm'
import { playbackSessions, mediaItems, mediaVersions, mediaFiles } from '../db/schema'
import { ok, err } from '../lib/response'
import type { DrizzleDB } from '../db/client'
import type { PlaybackState } from '@helix/shared'
import { makeRequireAuth } from '../middleware/auth'
import { canPlayLibrary } from '../lib/permissions'

export async function playbackRoutes(
  app: FastifyInstance,
  opts: { db: DrizzleDB; localNodeId: string }
) {
  const { db, localNodeId } = opts
  const requireAuth = makeRequireAuth(db)

  // POST /playback-sessions — create session when playback starts
  app.post<{
    Body: {
      media_item_id: string
      media_version_id: string
      media_file_id: string
    }
  }>('/', { preHandler: requireAuth }, async (req, reply) => {
    const { media_item_id, media_version_id, media_file_id } = req.body
    const user_id = req.user!.id

    if (!media_item_id || !media_version_id || !media_file_id) {
      reply.status(400)
      return err('media_item_id, media_version_id, and media_file_id are required')
    }

    // Verify referenced entities exist and belong together
    const [mediaItem] = await db.select({ id: mediaItems.id, library_id: mediaItems.library_id }).from(mediaItems).where(eq(mediaItems.id, media_item_id))
    if (!mediaItem) {
      reply.status(404)
      return err('Media item not found')
    }

    // Sessions may only be opened for media the caller is allowed to play.
    if (!await canPlayLibrary(req.user!, mediaItem.library_id, db)) {
      reply.status(403)
      return err('Playback not permitted for this library')
    }

    const [mediaVersion] = await db.select({ id: mediaVersions.id, media_item_id: mediaVersions.media_item_id }).from(mediaVersions).where(eq(mediaVersions.id, media_version_id))
    if (!mediaVersion || mediaVersion.media_item_id !== media_item_id) {
      reply.status(404)
      return err('Media version not found')
    }

    const [mediaFile] = await db.select({ id: mediaFiles.id, media_version_id: mediaFiles.media_version_id }).from(mediaFiles).where(eq(mediaFiles.id, media_file_id))
    if (!mediaFile || mediaFile.media_version_id !== media_version_id) {
      reply.status(404)
      return err('Media file not found')
    }

    const now = new Date().toISOString()
    const id = crypto.randomUUID()

    await db.insert(playbackSessions).values({
      id,
      user_id,
      node_id: localNodeId,
      media_item_id,
      media_version_id,
      media_file_id,
      state: 'starting',
      started_at: now,
      updated_at: now,
    })

    const [created] = await db.select().from(playbackSessions).where(eq(playbackSessions.id, id))
    reply.status(201)
    return ok(created)
  })

  // PATCH /playback-sessions/:id — update state and/or position
  app.patch<{
    Params: { id: string }
    Body: {
      state?: PlaybackState
      position_seconds?: number
    }
  }>('/:id', { preHandler: requireAuth }, async (req, reply) => {
    const { state, position_seconds } = req.body

    if (!state && position_seconds === undefined) {
      reply.status(400)
      return err('At least one of state or position_seconds is required')
    }

    const validStates: PlaybackState[] = ['starting', 'playing', 'paused', 'stopped', 'error']
    if (state && !validStates.includes(state)) {
      reply.status(400)
      return err(`Invalid state: ${state}. Must be one of: ${validStates.join(', ')}`)
    }

    const [existing] = await db
      .select()
      .from(playbackSessions)
      .where(eq(playbackSessions.id, req.params.id))

    // Ownership: a session can only be updated by the user who opened it. A foreign
    // session id is indistinguishable from a missing one (no existence oracle).
    if (!existing || existing.user_id !== req.user!.id) {
      reply.status(404)
      return err('Playback session not found')
    }

    const now = new Date().toISOString()
    const updates: Partial<typeof playbackSessions.$inferInsert> = { updated_at: now }
    if (state) updates.state = state

    await db
      .update(playbackSessions)
      .set(updates)
      .where(eq(playbackSessions.id, req.params.id))

    const [updated] = await db
      .select()
      .from(playbackSessions)
      .where(eq(playbackSessions.id, req.params.id))

    return ok(updated)
  })
}
