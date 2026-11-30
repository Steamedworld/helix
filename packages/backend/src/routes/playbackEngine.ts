import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { existsSync } from 'fs'
import { and, eq, isNull } from 'drizzle-orm'
import type { DrizzleDB } from '../db/client'
import { mediaFiles, mediaItems, mediaStreams, mediaVersions, users } from '../db/schema'
import { ok, err } from '../lib/response'
import { makeRequireAdmin, makeRequireAuth, getCurrentUser, COOKIE_NAME, streamBindingOf, type AuthUser } from '../middleware/auth'
import { isStreamBindingLive } from '../services/auth/deviceSessions'
import { canPlayLibrary } from '../lib/permissions'
import { signStreamToken, verifyStreamToken } from '../lib/signedTokens'
import { getPlaybackSource } from '../services/federation/sourceSelection'
import { deriveSessionBinding } from '../services/federation/playbackRefreshToken'
import { probeAndStoreMediaFile, keyframeAtOrBefore } from '../services/playback/probe'
import { getServerPlaybackCapabilities, qualifyEncoders } from '../services/playback/serverCapabilities'
import {
  DEFAULT_CLIENT_PROFILE, decidePlayback, QUALITY_HEIGHTS,
  type ClientProfile, type DecisionStream, type QualityPreference,
} from '../services/playback/decision'
import { ConversionBusyError, conversionDiagnostics, startConversion, type ConversionMode } from '../services/playback/transcodeSessions'
import { loadSubtitleAsVtt, shiftVtt, SubtitleError } from '../services/playback/subtitles'
import { getPreferences } from '../services/viewer/preferences'
import { logger } from '../lib/logger'

const TOKEN_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
const CODEC_TOKEN_RE = /^[a-z0-9.-]{1,24}$/
const QUALITIES: QualityPreference[] = ['original', '2160p', '1080p', '720p', '480p']
const ALLOWED_HEIGHTS = new Set(Object.values(QUALITY_HEIGHTS))

function sanitizeList(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null
  return v.slice(0, 32).filter((x): x is string => typeof x === 'string').map((x) => x.toLowerCase()).filter((x) => CODEC_TOKEN_RE.test(x))
}

/** Validate a client-declared decoding profile; anything malformed falls back to defaults. */
export function parseClientProfile(raw: unknown): ClientProfile {
  if (!raw || typeof raw !== 'object') return DEFAULT_CLIENT_PROFILE
  const r = raw as Record<string, unknown>
  const containers = sanitizeList(r.containers)
  const videoCodecs = sanitizeList(r.videoCodecs)
  const audioCodecs = sanitizeList(r.audioCodecs)
  const maxHeight = typeof r.maxHeight === 'number' && Number.isInteger(r.maxHeight) && r.maxHeight > 0 && r.maxHeight <= 4320 ? r.maxHeight : null
  return {
    containers: containers && containers.length ? containers : DEFAULT_CLIENT_PROFILE.containers,
    videoCodecs: videoCodecs && videoCodecs.length ? videoCodecs : DEFAULT_CLIENT_PROFILE.videoCodecs,
    audioCodecs: audioCodecs && audioCodecs.length ? audioCodecs : DEFAULT_CLIENT_PROFILE.audioCodecs,
    maxHeight,
    hdr: r.hdr === true,
  }
}

function sendJsonError(reply: FastifyReply, status: number, message: string) {
  reply.header('Content-Type', 'application/json')
  return reply.status(status).send(JSON.stringify(err(message)))
}

async function loadAuthUser(db: DrizzleDB, userId: string): Promise<AuthUser | null> {
  const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1)
  if (!u || u.disabled) return null
  return { id: u.id, username: u.username ?? '', displayName: u.display_name, role: u.role }
}

/**
 * Authorise access to one local media file via signed stream token (scoped to file +
 * user) or session cookie. can_play is re-checked against the current permission
 * state in both paths, so a revoked grant takes effect before the token expires.
 */
async function authorizeFile(
  req: FastifyRequest<{ Params: { id: string }; Querystring: { token?: string } }>,
  reply: FastifyReply,
  db: DrizzleDB,
  localNodeId: string
): Promise<{ user: AuthUser; file: typeof mediaFiles.$inferSelect } | null> {
  const fileId = req.params.id
  let user: AuthUser | null = null
  const token = req.query.token
  if (token) {
    if (!TOKEN_RE.test(token)) { sendJsonError(reply, 401, 'Invalid or expired stream token'); return null }
    const v = verifyStreamToken(token)
    if (!v) { sendJsonError(reply, 401, 'Invalid or expired stream token'); return null }
    if (v.fileId !== fileId) { sendJsonError(reply, 403, 'Token does not match requested file'); return null }
    // A token bound to a session stops authorising new requests the moment that session is revoked.
    if (v.binding && !(await isStreamBindingLive(db, v.binding))) { sendJsonError(reply, 401, 'Invalid or expired stream token'); return null }
    user = await loadAuthUser(db, v.userId)
    if (!user) { sendJsonError(reply, 401, 'Invalid or expired stream token'); return null }
  } else {
    const auth = await getCurrentUser(req, db)
    if (!auth) { sendJsonError(reply, 401, 'Authentication required'); return null }
    user = auth.user
  }
  const [file] = await db.select().from(mediaFiles).where(eq(mediaFiles.id, fileId)).limit(1)
  if (!file) { sendJsonError(reply, 404, 'Media file not found'); return null }
  if (!(await canPlayLibrary(user, file.library_id, db))) { sendJsonError(reply, 403, 'Playback not permitted for this library'); return null }
  if (file.node_id !== localNodeId) { sendJsonError(reply, 403, 'File is not on the local node'); return null }
  if (file.missing_at !== null || !existsSync(file.path)) { sendJsonError(reply, 404, 'This file is currently missing from the library'); return null }
  return { user, file }
}

function toDecisionStreams(rows: Array<typeof mediaStreams.$inferSelect>): DecisionStream[] {
  return rows
    .sort((a, b) => (a.kind === b.kind ? a.type_index - b.type_index : a.kind.localeCompare(b.kind)))
    .map((r) => ({
      id: r.id, kind: r.kind, typeIndex: r.type_index, codec: r.codec, language: r.language, title: r.title,
      channels: r.channels, width: r.width, height: r.height, isDefault: r.is_default === 1,
      isForced: r.is_forced === 1, isHearingImpaired: r.is_hearing_impaired === 1, source: r.source,
      hdrFormat: r.hdr_format ?? null,
    }))
}

export async function playbackEngineRoutes(
  app: FastifyInstance,
  opts: { db: DrizzleDB; localNodeId: string; baseUrl?: string | null; dataDir?: string }
) {
  const { db, localNodeId, dataDir } = opts
  const baseUrl = opts.baseUrl ?? null
  const requireAuth = makeRequireAuth(db)
  const requireAdmin = makeRequireAdmin(db)

  // ── POST /media/:id/playback-decision ───────────────────────────────────────
  app.post<{
    Params: { id: string }
    Body: { client?: unknown; audioTrack?: unknown; subtitleTrack?: unknown; quality?: unknown; startSeconds?: unknown }
  }>('/media/:id/playback-decision', { preHandler: requireAuth }, async (req, reply) => {
    const user = req.user!
    const body = req.body ?? {}
    const [item] = await db.select({ id: mediaItems.id, library_id: mediaItems.library_id }).from(mediaItems).where(eq(mediaItems.id, req.params.id)).limit(1)
    if (!item) { reply.status(404); return err('Media item not found') }
    if (!(await canPlayLibrary(user, item.library_id, db))) { reply.status(403); return err('Playback not permitted for this library') }

    const rawSessionToken = req.cookies?.[COOKIE_NAME]
    const sessionBinding = rawSessionToken ? deriveSessionBinding(rawSessionToken) : undefined
    const result = await getPlaybackSource(item.id, db, localNodeId, baseUrl, user.id, dataDir, sessionBinding, streamBindingOf(req))
    if (!result.source || result.source.code !== 'local_playable') {
      // Remote and unavailable items keep their existing (Trusted Home) playback path.
      return ok({ local: false as const })
    }
    const source = result.source

    const audioTrack = typeof body.audioTrack === 'number' && Number.isInteger(body.audioTrack) && body.audioTrack >= 0 && body.audioTrack < 64 ? body.audioTrack : null
    const subtitleTrack = body.subtitleTrack === 'off' ? 'off' : typeof body.subtitleTrack === 'string' && /^[0-9a-f-]{36}$/.test(body.subtitleTrack) ? body.subtitleTrack : undefined
    const quality = typeof body.quality === 'string' && QUALITIES.includes(body.quality as QualityPreference) ? body.quality as QualityPreference : null
    let startSeconds = typeof body.startSeconds === 'number' && Number.isFinite(body.startSeconds) && body.startSeconds > 0 ? body.startSeconds : 0

    let [file] = await db.select().from(mediaFiles).where(eq(mediaFiles.id, source.fileId)).limit(1)
    if (file && file.probed_at === null) {
      await probeAndStoreMediaFile(db, file.id)
      ;[file] = await db.select().from(mediaFiles).where(eq(mediaFiles.id, source.fileId)).limit(1)
    }
    const [version] = await db.select().from(mediaVersions).where(eq(mediaVersions.id, source.versionId)).limit(1)
    const streams = await db.select().from(mediaStreams).where(eq(mediaStreams.media_file_id, source.fileId))
    const prefs = await getPreferences(db, user.id)
    const server = await getServerPlaybackCapabilities()

    const decision = decidePlayback(
      {
        container: version?.container ?? file?.extension ?? null,
        videoCodec: version?.video_codec ?? null,
        audioCodec: version?.audio_codec ?? null,
        width: version?.resolution_width ?? null,
        height: version?.resolution_height ?? null,
        durationSeconds: version?.duration_seconds ?? null,
        probed: file?.probe_status === 'ok',
        streams: toDecisionStreams(streams),
      },
      parseClientProfile(body.client),
      { canRemux: server.canRemux, canTranscode: server.canTranscode, canTonemap: server.canTonemap },
      { audioTrack, subtitleTrack, quality, preferences: prefs }
    )

    const token = signStreamToken(source.fileId, user.id, streamBindingOf(req))
    const base = baseUrl ?? ''
    let streamUrl: string | null = null
    let seekMode: 'native' | 'restart' = 'native'
    if (decision.strategy === 'direct_play') {
      streamUrl = source.streamUrl
    } else if (decision.strategy !== 'unsupported') {
      const mode: ConversionMode = decision.strategy === 'remux' ? 'remux' : decision.strategy === 'audio_transcode' ? 'audio' : 'transcode'
      // Stream copy starts on a keyframe: align the offset so the player's timeline
      // (and therefore seeking, resume and saved progress) stays exact.
      if (mode !== 'transcode' && startSeconds > 0 && file) {
        startSeconds = await keyframeAtOrBefore(file.path, startSeconds)
      }
      const params = new URLSearchParams({ token, mode })
      if (decision.audioTrack !== null) params.set('audio', String(decision.audioTrack))
      if (decision.targetHeight) params.set('height', String(decision.targetHeight))
      if (mode === 'transcode' && decision.tonemap) params.set('tonemap', '1')
      if (mode === 'transcode' && decision.burnSubtitle) params.set('sub', String(decision.burnSubtitle.typeIndex))
      if (startSeconds > 0) params.set('start', startSeconds.toFixed(3))
      streamUrl = `${base}/api/v1/media-files/${source.fileId}/transcode?${params.toString()}`
      seekMode = 'restart'
    }

    const subtitleUrl = (id: string) => `${base}/api/v1/media-files/${source.fileId}/subtitles/${id}?token=${token}`
    return ok({
      local: true as const,
      fileId: source.fileId,
      versionId: source.versionId,
      strategy: decision.strategy,
      reasons: decision.reasons,
      explanation: decision.explanation,
      streamUrl,
      seekMode,
      startSeconds: seekMode === 'restart' ? startSeconds : 0,
      durationSeconds: version?.duration_seconds ?? null,
      audioTrack: decision.audioTrack,
      audioTracks: decision.audioTracks,
      subtitleTracks: decision.subtitleTracks.map((t) => ({ ...t, url: t.deliverable ? subtitleUrl(t.id) : null })),
      subtitle: decision.subtitle ? { ...decision.subtitle, url: subtitleUrl(decision.subtitle.id) } : null,
      subtitleNotice: decision.subtitleNotice,
      burnedSubtitle: decision.burnSubtitle ? { id: decision.burnSubtitle.id, label: decision.burnSubtitle.label } : null,
      hdr: decision.hdr,
      tonemap: decision.tonemap,
      quality: decision.quality,
      targetHeight: decision.targetHeight,
      sourceHeight: version?.resolution_height ?? null,
      expiresAt: source.expiresAt,
      refreshAfter: source.refreshAfter,
    })
  })

  // ── GET /media-files/:id/transcode ──────────────────────────────────────────
  app.get<{ Params: { id: string }; Querystring: { token?: string; mode?: string; audio?: string; height?: string; start?: string; tonemap?: string; sub?: string } }>(
    '/media-files/:id/transcode',
    async (req, reply) => {
      const auth = await authorizeFile(req, reply, db, localNodeId)
      if (!auth) return reply
      const q = req.query
      const mode = q.mode === 'remux' || q.mode === 'audio' || q.mode === 'transcode' ? q.mode : null
      if (!mode) return sendJsonError(reply, 400, 'mode must be remux, audio or transcode')
      const audio = q.audio !== undefined ? Number(q.audio) : null
      if (audio !== null && (!Number.isInteger(audio) || audio < 0 || audio > 63)) return sendJsonError(reply, 400, 'Invalid audio track')
      const height = q.height !== undefined ? Number(q.height) : null
      if (height !== null && !ALLOWED_HEIGHTS.has(height)) return sendJsonError(reply, 400, 'Invalid height')
      const start = q.start !== undefined ? Number(q.start) : 0
      if (!Number.isFinite(start) || start < 0 || start > 7 * 24 * 3600) return sendJsonError(reply, 400, 'Invalid start position')

      const sub = q.sub !== undefined ? Number(q.sub) : null
      if (sub !== null && (!Number.isInteger(sub) || sub < 0 || sub > 63)) return sendJsonError(reply, 400, 'Invalid subtitle track')
      const server = await getServerPlaybackCapabilities()
      if (sub !== null && !server.canBurnSubtitles) return sendJsonError(reply, 503, 'Subtitle burn-in is not available on this Home')
      if (!server.canRemux || (mode !== 'remux' && !server.canTranscode)) {
        return sendJsonError(reply, 503, 'Media conversion is not available on this Home')
      }
      let proc
      try {
        proc = startConversion(`${auth.user.id}:${auth.file.id}`, {
          inputPath: auth.file.path, mode, audioTrack: audio, targetHeight: height, startSeconds: start,
          tonemap: q.tonemap === '1' && server.canTonemap, burnSubtitle: sub,
          videoEncoder: server.activeVideoEncoder ?? 'libx264',
        })
      } catch (e) {
        if (e instanceof ConversionBusyError) {
          reply.header('Retry-After', '5')
          return sendJsonError(reply, 503, e.scope === 'user' ? 'You already have a conversion running. Stop it first, or try again in a moment.' : 'Helix is busy converting other media. Try again in a moment.')
        }
        logger.warn({ fileId: auth.file.id }, '[playback] Failed to start conversion')
        return sendJsonError(reply, 500, 'Playback conversion could not start')
      }
      const kill = () => { if (proc.exitCode === null) proc.kill('SIGKILL') }
      req.raw.on('close', kill)
      reply.header('Content-Type', 'video/mp4')
      reply.header('Cache-Control', 'no-store')
      reply.header('Accept-Ranges', 'none')
      reply.header('X-Helix-Playback-Mode', mode)
      return reply.status(200).send(proc.stdout)
    }
  )

  // ── GET /media-files/:id/subtitles/:streamId ────────────────────────────────
  app.get<{ Params: { id: string; streamId: string }; Querystring: { token?: string; offset?: string } }>(
    '/media-files/:id/subtitles/:streamId',
    async (req, reply) => {
      const auth = await authorizeFile(req as unknown as FastifyRequest<{ Params: { id: string }; Querystring: { token?: string } }>, reply, db, localNodeId)
      if (!auth) return reply
      const [stream] = await db.select().from(mediaStreams)
        .where(and(eq(mediaStreams.id, req.params.streamId), eq(mediaStreams.media_file_id, auth.file.id), eq(mediaStreams.kind, 'subtitle')))
        .limit(1)
      if (!stream) return sendJsonError(reply, 404, 'Subtitle track not found')
      const offset = req.query.offset !== undefined ? Number(req.query.offset) : 0
      if (!Number.isFinite(offset) || offset < 0) return sendJsonError(reply, 400, 'Invalid offset')
      try {
        const vtt = await loadSubtitleAsVtt(auth.file.path, {
          id: stream.id, codec: stream.codec, source: stream.source, streamIndex: stream.stream_index, sidecarFilename: stream.sidecar_filename,
        })
        reply.header('Content-Type', 'text/vtt; charset=utf-8')
        reply.header('Cache-Control', 'private, max-age=300')
        return reply.send(shiftVtt(vtt, offset))
      } catch (e) {
        if (e instanceof SubtitleError) {
          const status = e.code === 'unsupported_format' ? 415 : e.code === 'conversion_failed' ? 502 : 404
          return sendJsonError(reply, status, e.message)
        }
        return sendJsonError(reply, 500, 'Subtitle could not be loaded')
      }
    }
  )

  // ── Admin: server capability report and qualification ──────────────────────
  app.get('/admin/playback/capabilities', { preHandler: requireAdmin }, async () => {
    return ok({ ...(await getServerPlaybackCapabilities()), load: conversionDiagnostics() })
  })

  app.post('/admin/playback/capabilities/qualify', { preHandler: requireAdmin }, async () => {
    return ok(await qualifyEncoders())
  })

  // ── Admin: probe files that have never been analysed ───────────────────────
  app.post<{ Body: { limit?: number } }>('/admin/playback/probe', { preHandler: requireAdmin }, async (req) => {
    const limit = Math.min(Math.max(Number(req.body?.limit ?? 50) || 50, 1), 500)
    const pending = await db.select({ id: mediaFiles.id }).from(mediaFiles)
      .where(and(eq(mediaFiles.node_id, localNodeId), isNull(mediaFiles.probed_at), isNull(mediaFiles.missing_at)))
      .limit(limit)
    let probed = 0
    for (const f of pending) {
      await probeAndStoreMediaFile(db, f.id)
      probed++
    }
    return ok({ probed })
  })
}
