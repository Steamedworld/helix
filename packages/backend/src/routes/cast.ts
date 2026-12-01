import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { and, eq } from 'drizzle-orm'
import { castHandoffs, deviceSessions, mediaFiles, mediaItems } from '../db/schema'
import { ok, err } from '../lib/response'
import type { DrizzleDB } from '../db/client'
import { makeRequireAuth } from '../middleware/auth'
import { canPlayLibrary } from '../lib/permissions'
import { signStreamToken } from '../lib/signedTokens'
import { Throttle } from '../lib/throttle'
import { setReceiver, listReceivers, describeReceivers, adapterStatuses, createHandoff, pendingFor, ensureLive, handoffView, COMMANDS, ACTIVE_STATES, type CastCommand } from '../services/cast'
import { existsSync } from 'fs'

const EXTERNAL_GRANT_TTL_S = 10 * 60
const LANG = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/

/** Native-device-only casting between a member's own devices (local-first), plus a short-lived external receiver grant. */
export async function castRoutes(app: FastifyInstance, opts: { db: DrizzleDB; localNodeId: string; baseUrl?: string | null }) {
  const { db, localNodeId } = opts
  const requireAuth = makeRequireAuth(db)
  const createByDevice = new Throttle(20, 10 * 60 * 1000)
  const commandByDevice = new Throttle(300, 10 * 60 * 1000)
  const grantByDevice = new Throttle(30, 10 * 60 * 1000)
  const nativeOnly = async (req: FastifyRequest, reply: FastifyReply) => {
    await requireAuth(req, reply)
    if (reply.sent) return
    if (!req.deviceSessionId) reply.status(403).send({ ...err('Casting is available between signed-in apps and devices.'), code: 'native_device_required' })
  }
  const fail = (reply: FastifyReply, status: number, code: string, msg: string) => { reply.status(status); return { ...err(msg), code } }

  // Receiver opt-in (TV). `autoAccept` is the TV owner's explicit choice; default is an on-screen confirmation.
  app.post<{ Body: { enabled?: unknown; autoAccept?: unknown } }>('/receiver', { preHandler: nativeOnly }, async (req, reply) => {
    const r = await setReceiver(db, req.deviceSessionId!, req.body?.enabled === true, req.body?.autoAccept === true)
    if (!r.ok) return fail(reply, r.code === 'session_ended' ? 401 : 403, r.code, 'Only a Helix TV can receive playback.')
    return ok({ enabled: req.body?.enabled === true })
  })

  // `?details=1` adds kind, availability, capabilities and active playback (Helix Connect picker); `?includeUnavailable=1` also lists opted-in TVs not seen recently.
  app.get<{ Querystring: { details?: string; includeUnavailable?: string } }>('/receivers', { preHandler: nativeOnly }, async (req) => {
    if (req.query?.details === '1' || req.query?.includeUnavailable === '1') return ok(await describeReceivers(db, req.user!.id, req.deviceSessionId!, { includeUnavailable: req.query?.includeUnavailable === '1' }))
    return ok(await listReceivers(db, req.user!.id, req.deviceSessionId!))
  })

  // What each receiver family can do in this build (Helix TV, Google Cast, DLNA). Nothing here reveals devices.
  app.get('/adapters', { preHandler: nativeOnly }, async () => ok(adapterStatuses()))

  app.post<{ Body: { receiverId?: unknown; mediaItemId?: unknown; positionSeconds?: unknown; audioLanguage?: unknown; subtitleLanguage?: unknown } }>('/handoffs', { preHandler: nativeOnly }, async (req, reply) => {
    if (!createByDevice.hit(req.deviceSessionId!)) { reply.status(429).header('Retry-After', '600'); return err('Too many cast requests. Try again later.') }
    const b = req.body ?? {}
    const receiverId = typeof b.receiverId === 'string' ? b.receiverId : ''; const mediaItemId = typeof b.mediaItemId === 'string' ? b.mediaItemId : ''
    const pos = typeof b.positionSeconds === 'number' && Number.isFinite(b.positionSeconds) && b.positionSeconds >= 0 && b.positionSeconds < 1e6 ? b.positionSeconds : 0
    const lang = (v: unknown) => (typeof v === 'string' && LANG.test(v) ? v : null)
    if (!/^[0-9a-f-]{36}$/.test(receiverId) || !/^[0-9a-f-]{36}$/.test(mediaItemId)) return fail(reply, 400, 'bad_request', 'receiverId and mediaItemId are required')
    const [item] = await db.select({ library_id: mediaItems.library_id }).from(mediaItems).where(eq(mediaItems.id, mediaItemId)).limit(1)
    if (!item || !(await canPlayLibrary(req.user!, item.library_id, db))) return fail(reply, 404, 'not_found', 'Media item not found')
    const r = await createHandoff(db, { userId: req.user!.id, controllerSessionId: req.deviceSessionId!, receiverSessionId: receiverId, mediaItemId, startSeconds: pos, audioLanguage: lang(b.audioLanguage), subtitleLanguage: lang(b.subtitleLanguage) })
    if (!r.ok) return fail(reply, r.code === 'receiver_unavailable' ? 409 : 404, r.code, r.code === 'receiver_unavailable' ? 'That TV is not available right now.' : 'Receiver not found')
    return ok(handoffView(r.handoff))
  })

  // Receiver polls for pending handoffs (this is also its presence heartbeat).
  app.get('/inbox', { preHandler: nativeOnly }, async (req) => {
    const [me] = await db.select({ auto: deviceSessions.cast_auto_accept, on: deviceSessions.cast_receiver }).from(deviceSessions).where(eq(deviceSessions.id, req.deviceSessionId!)).limit(1)
    return ok({ receiver: me?.on === 1, autoAccept: me?.auto === 1, handoffs: me?.on === 1 ? await pendingFor(db, req.deviceSessionId!) : [] })
  })

  async function mine(req: FastifyRequest<{ Params: { id: string } }>) {
    const [h] = await db.select().from(castHandoffs).where(eq(castHandoffs.id, req.params.id)).limit(1)
    if (!h || h.user_id !== req.user!.id) return null
    const role = h.receiver_session_id === req.deviceSessionId ? 'receiver' : h.controller_session_id === req.deviceSessionId ? 'controller' : null
    return role ? { h: await ensureLive(db, h), role } : null
  }
  const isActive = (state: string) => (ACTIVE_STATES as readonly string[]).includes(state)

  app.get<{ Params: { id: string } }>('/handoffs/:id', { preHandler: nativeOnly }, async (req, reply) => {
    const m = await mine(req); if (!m) return fail(reply, 404, 'not_found', 'Not found')
    return ok(handoffView(m.h))
  })

  app.post<{ Params: { id: string }; Body: { accept?: unknown } }>('/handoffs/:id/respond', { preHandler: nativeOnly }, async (req, reply) => {
    const m = await mine(req); if (!m || m.role !== 'receiver') return fail(reply, 404, 'not_found', 'Not found')
    if (m.h.state !== 'pending') return fail(reply, 410, 'handoff_ended', 'This handoff is no longer available.')
    const state = req.body?.accept === true ? 'accepted' : 'declined'
    await db.update(castHandoffs).set({ state, updated_at: Date.now() }).where(and(eq(castHandoffs.id, m.h.id), eq(castHandoffs.state, 'pending')))
    return ok(handoffView({ ...m.h, state }))
  })

  // Receiver reports state/position and receives the latest controller command in the answer.
  app.post<{ Params: { id: string }; Body: { state?: unknown; positionSeconds?: unknown; durationSeconds?: unknown } }>('/handoffs/:id/status', { preHandler: nativeOnly }, async (req, reply) => {
    const m = await mine(req); if (!m || m.role !== 'receiver') return fail(reply, 404, 'not_found', 'Not found')
    if (!isActive(m.h.state) || m.h.state === 'pending') return fail(reply, 410, 'handoff_ended', 'This handoff is no longer available.')
    const st = typeof req.body?.state === 'string' && ['playing', 'paused', 'ended', 'error'].includes(req.body.state) ? req.body.state : m.h.state
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e6 ? v : null)
    await db.update(castHandoffs).set({ state: st, position_seconds: num(req.body?.positionSeconds) ?? m.h.position_seconds, duration_seconds: num(req.body?.durationSeconds) ?? m.h.duration_seconds, updated_at: Date.now() }).where(eq(castHandoffs.id, m.h.id))
    const [fresh] = await db.select().from(castHandoffs).where(eq(castHandoffs.id, m.h.id)).limit(1)
    return ok(handoffView(fresh))
  })

  // Controller: play / pause / seek / stop(=disconnect).
  app.post<{ Params: { id: string }; Body: { type?: unknown; value?: unknown } }>('/handoffs/:id/command', { preHandler: nativeOnly }, async (req, reply) => {
    if (!commandByDevice.hit(req.deviceSessionId!)) { reply.status(429); return err('Too many commands.') }
    const m = await mine(req); if (!m || m.role !== 'controller') return fail(reply, 404, 'not_found', 'Not found')
    if (!isActive(m.h.state)) return fail(reply, 410, 'handoff_ended', 'This handoff is no longer available.')
    const type = typeof req.body?.type === 'string' && (COMMANDS as readonly string[]).includes(req.body.type) ? req.body.type as CastCommand : null
    const value = typeof req.body?.value === 'number' && Number.isFinite(req.body.value) && req.body.value >= 0 && req.body.value < 1e6 ? req.body.value : null
    if (!type || (type === 'seek' && value === null)) return fail(reply, 400, 'bad_request', 'Unknown command')
    await db.update(castHandoffs).set({ command_seq: m.h.command_seq + 1, command_type: type, command_value: value, updated_at: Date.now() }).where(eq(castHandoffs.id, m.h.id))
    const [fresh] = await db.select().from(castHandoffs).where(eq(castHandoffs.id, m.h.id)).limit(1)
    return ok(handoffView(fresh))
  })

  // Controller: bring playback back. The receiver is told to stop; the controller learns the last confirmed place.
  app.post<{ Params: { id: string } }>('/handoffs/:id/return', { preHandler: nativeOnly }, async (req, reply) => {
    const m = await mine(req); if (!m || m.role !== 'controller') return fail(reply, 404, 'not_found', 'Not found')
    const place = m.h.position_seconds
    if (isActive(m.h.state)) await db.update(castHandoffs).set({ state: 'returned', command_seq: m.h.command_seq + 1, command_type: 'stop', command_value: null, updated_at: Date.now() }).where(eq(castHandoffs.id, m.h.id))
    return ok({ positionSeconds: place ?? m.h.start_seconds, confirmed: place !== null })
  })

  // Foundation for external receivers (e.g. Google Cast): a short-lived, file-scoped, session-bound stream URL.
  // Nothing about the member's identity, no persistent credential and no federation credential is included.
  app.post<{ Body: { mediaItemId?: unknown; receiverKind?: unknown } }>('/external-grant', { preHandler: nativeOnly }, async (req, reply) => {
    if (!grantByDevice.hit(req.deviceSessionId!)) { reply.status(429); return err('Too many requests.') }
    // A grant for a named external receiver family is issued only when that family is configured. DLNA is deferred: never.
    if (req.body?.receiverKind !== undefined) {
      const a = adapterStatuses().find((x) => x.kind === req.body!.receiverKind)
      if (!a || a.kind === 'helix_tv' || a.state !== 'available') return fail(reply, 409, 'receiver_not_configured', 'That kind of screen is not set up on this Home.')
    }
    const id = typeof req.body?.mediaItemId === 'string' ? req.body.mediaItemId : ''
    if (!/^[0-9a-f-]{36}$/.test(id)) return fail(reply, 400, 'bad_request', 'mediaItemId is required')
    const [item] = await db.select({ library_id: mediaItems.library_id }).from(mediaItems).where(eq(mediaItems.id, id)).limit(1)
    if (!item || !(await canPlayLibrary(req.user!, item.library_id, db))) return fail(reply, 404, 'not_found', 'Media item not found')
    const files = await db.select().from(mediaFiles).where(and(eq(mediaFiles.media_item_id, id), eq(mediaFiles.node_id, localNodeId)))
    const file = files.find((f) => f.missing_at === null && existsSync(f.path))
    if (!file) return fail(reply, 404, 'file_unavailable', 'This title is not available on this Home.')
    const token = signStreamToken(file.id, req.user!.id, { kind: 'd', id: req.deviceSessionId! }, EXTERNAL_GRANT_TTL_S)
    return ok({ url: `/api/v1/media-files/${file.id}/stream?token=${token}`, expiresAt: Date.now() + EXTERNAL_GRANT_TTL_S * 1000, strategy: 'direct_file',
      note: 'Direct file only: the receiver must support the container and codecs. The URL stops working if this device is signed out.' })
  })
}
