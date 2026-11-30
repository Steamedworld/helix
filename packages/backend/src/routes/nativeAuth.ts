import type { FastifyInstance } from 'fastify'
import { eq } from 'drizzle-orm'
import { users } from '../db/schema'
import { ok, err } from '../lib/response'
import type { DrizzleDB } from '../db/client'
import { hashPassword, verifyPassword } from '../services/auth/password'
import { makeRequireAuth } from '../middleware/auth'
import {
  createDeviceSession, refreshDeviceSession, revokeDeviceSession, listDeviceSessions, getDeviceSession,
  ACCESS_TTL_MS, REFRESH_TTL_MS, DEVICE_PLATFORMS,
} from '../services/auth/deviceSessions'
import { Throttle } from '../lib/throttle'
import { startPairing, lookupPairing, decidePairing, pollPairing, normalizeCode, formatCode, PAIRING_TTL_MS } from '../services/auth/devicePairing'

export const NATIVE_API_VERSION = 1

export async function nativeAuthRoutes(app: FastifyInstance, opts: { db: DrizzleDB }) {
  const { db } = opts
  const requireAuth = makeRequireAuth(db)
  // Computed once so unknown-user logins cost the same as wrong-password logins.
  const DUMMY_HASH = await hashPassword(crypto.randomUUID())
  const loginByAccount = new Throttle(8, 5 * 60 * 1000)
  const loginByIp = new Throttle(40, 5 * 60 * 1000)
  const refreshByIp = new Throttle(120, 5 * 60 * 1000)

  const pairStartByIp = new Throttle(10, 10 * 60 * 1000)
  const pairPollByIp = new Throttle(600, 5 * 60 * 1000)
  const pairPollById = new Throttle(150, 5 * 60 * 1000)
  const pairDecideByUser = new Throttle(10, 5 * 60 * 1000)
  const pairDecideByIp = new Throttle(30, 5 * 60 * 1000)
  const tooMany = (reply: import('fastify').FastifyReply) => { reply.status(429).header('Retry-After', '300'); return err('Too many attempts. Try again later.') }

  const userView = (u: { id: string; username: string | null; display_name: string; role: string }) => ({
    id: u.id, username: u.username, displayName: u.display_name, role: u.role,
  })

  // GET /api/v1/auth/native/capabilities — public, no secrets. Lets a client validate a Home address
  // and negotiate before signing in.
  app.get('/native/capabilities', async () => ok({
    product: 'helix',
    apiVersion: NATIVE_API_VERSION,
    auth: {
      modes: ['bearer-device-session'],
      accessTokenTtlSeconds: ACCESS_TTL_MS / 1000,
      refreshTokenTtlSeconds: REFRESH_TTL_MS / 1000,
      refreshRotation: 'single-use',
      platforms: DEVICE_PLATFORMS,
    },
    features: ['playback-decision', 'failover', 'watch-progress', 'recommendations', 'watchlist', 'device-sessions'],
  }))

  // POST /api/v1/auth/native/login
  app.post<{ Body: { username?: string; password?: string; device?: { name?: string; platform?: string } } }>(
    '/native/login', async (req, reply) => {
      const { username, password, device } = req.body ?? {}
      if (typeof username !== 'string' || typeof password !== 'string' || !username || !password
        || username.length > 64 || password.length > 256) {
        reply.status(401); return err('Invalid credentials')
      }
      const acct = `${username.toLowerCase()}`
      if (!loginByIp.hit(req.ip) || !loginByAccount.hit(acct)) {
        reply.status(429).header('Retry-After', '300'); return err('Too many attempts. Try again later.')
      }
      const [user] = await db.select().from(users).where(eq(users.username, username)).limit(1)
      const valid = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH)
      if (!user || !user.password_hash || !valid) { reply.status(401); return err('Invalid credentials') }
      if (user.disabled !== 0) { reply.status(403); return err('Account is disabled') }
      loginByAccount.clear(acct)

      const tokens = await createDeviceSession(db, user.id, device?.name, device?.platform)
      reply.header('Cache-Control', 'no-store')
      return ok({ ...tokens, user: userView(user) })
    })

  // POST /api/v1/auth/native/refresh — the refresh token itself is the credential.
  app.post<{ Body: { refreshToken?: string } }>('/native/refresh', async (req, reply) => {
    const token = req.body?.refreshToken
    if (!refreshByIp.hit(req.ip)) { reply.status(429).header('Retry-After', '300'); return err('Too many attempts. Try again later.') }
    if (typeof token !== 'string') { reply.status(401); return err('Invalid refresh credential') }
    const result = await refreshDeviceSession(db, token)
    if (!result.ok) {
      reply.status(401)
      // Same body for every failure kind: no oracle for which tokens exist. `code` lets the client
      // decide to sign out; it carries no secret.
      return { ok: false, error: 'Session ended. Sign in again.', code: 'session_ended' }
    }
    const [user] = await db.select().from(users).where(eq(users.id, result.userId)).limit(1)
    if (!user || user.disabled !== 0 || !user.username) {
      await revokeDeviceSession(db, result.tokens.deviceSessionId, 'admin')
      reply.status(401); return { ok: false, error: 'Session ended. Sign in again.', code: 'session_ended' }
    }
    reply.header('Cache-Control', 'no-store')
    return ok({ ...result.tokens, user: userView(user) })
  })

  // POST /api/v1/auth/native/logout — revokes only the calling device.
  app.post('/native/logout', { preHandler: requireAuth }, async (req, reply) => {
    if (!req.deviceSessionId) { reply.status(400); return err('Not a device session') }
    await revokeDeviceSession(db, req.deviceSessionId, 'logout')
    return ok({ ok: true })
  })

  // GET /api/v1/auth/devices — own device sessions; admins may pass ?scope=all for the whole Home.
  app.get<{ Querystring: { scope?: string } }>('/devices', { preHandler: requireAuth }, async (req, reply) => {
    const all = req.query?.scope === 'all'
    if (all && req.user!.role !== 'admin') { reply.status(403); return err('Admin access required') }
    const sessions = await listDeviceSessions(db, { userId: all ? undefined : req.user!.id, currentId: req.deviceSessionId })
    if (!all) return ok({ sessions })
    const names = new Map((await db.select().from(users)).map((u) => [u.id, u.display_name]))
    return ok({ sessions: sessions.map((s) => ({ ...s, userDisplayName: names.get(s.userId) ?? null })) })
  })

  // DELETE /api/v1/auth/devices/:id — owner or admin. 404 (not 403) for other users' sessions.
  app.delete<{ Params: { id: string } }>('/devices/:id', { preHandler: requireAuth }, async (req, reply) => {
    const row = await getDeviceSession(db, req.params.id)
    const isAdmin = req.user!.role === 'admin'
    if (!row || (row.user_id !== req.user!.id && !isAdmin)) { reply.status(404); return err('Device session not found') }
    await revokeDeviceSession(db, row.id, row.user_id === req.user!.id ? 'user' : 'admin')
    return ok({ revoked: true, current: row.id === req.deviceSessionId })
  })

  // ── Device pairing (TV). Grants the TV a device session for the approving member only. ──

  // POST /api/v1/auth/pair/start — public (the TV is not signed in). Returns a short-lived code to display.
  app.post<{ Body: { device?: { name?: string; platform?: string } } }>('/pair/start', async (req, reply) => {
    if (!pairStartByIp.hit(req.ip)) return tooMany(reply)
    const r = await startPairing(db, req.body?.device?.name, req.body?.device?.platform ?? 'android_tv')
    if (!r.ok) { reply.status(503).header('Retry-After', '60'); return err('Pairing is busy. Try again shortly.') }
    reply.header('Cache-Control', 'no-store')
    return ok({ pairingId: r.pairingId, code: formatCode(r.code), pollToken: r.pollToken, expiresAt: r.expiresAt, expiresInSeconds: PAIRING_TTL_MS / 1000, pollIntervalSeconds: 3 })
  })

  // POST /api/v1/auth/pair/poll — the TV waits for a decision. Tokens are delivered exactly once.
  app.post<{ Body: { pairingId?: string; pollToken?: string } }>('/pair/poll', async (req, reply) => {
    if (!pairPollByIp.hit(req.ip) || !pairPollById.hit(String(req.body?.pairingId ?? '').slice(0, 64))) return tooMany(reply)
    const r = await pollPairing(db, req.body?.pairingId, req.body?.pollToken, async (uid) => {
      const [u] = await db.select().from(users).where(eq(users.id, uid)).limit(1); return !!u && u.disabled === 0
    })
    reply.header('Cache-Control', 'no-store')
    if (r.state === 'unknown') { reply.status(404); return { ok: false, error: 'Pairing not found', code: 'pairing_gone' } }
    if (r.state === 'approved') {
      const [u] = await db.select().from(users).where(eq(users.id, r.userId)).limit(1)
      return ok({ state: 'approved', ...r.tokens, user: userView(u) })
    }
    return ok({ state: r.state })
  })

  // POST /api/v1/auth/pair/lookup — a signed-in member checks which device a code belongs to before approving.
  app.post<{ Body: { code?: string } }>('/pair/lookup', { preHandler: requireAuth }, async (req, reply) => {
    if (!pairDecideByUser.hit(req.user!.id) || !pairDecideByIp.hit(req.ip)) return tooMany(reply)
    const code = normalizeCode(req.body?.code)
    const found = code ? await lookupPairing(db, code) : null
    if (!found) { reply.status(404); return err('Code not found or expired') }
    return ok(found)
  })

  // POST /api/v1/auth/pair/approve — explicit approval (or denial) by a signed-in member.
  app.post<{ Body: { code?: string; decision?: string } }>('/pair/approve', { preHandler: requireAuth }, async (req, reply) => {
    if (!pairDecideByUser.hit(req.user!.id) || !pairDecideByIp.hit(req.ip)) return tooMany(reply)
    const code = normalizeCode(req.body?.code)
    const decision = req.body?.decision === 'deny' ? 'deny' : req.body?.decision === 'approve' ? 'approve' : null
    if (!code || !decision) { reply.status(400); return err('A code and a decision are required') }
    const done = await decidePairing(db, code, req.user!.id, decision === 'approve')
    if (!done) { reply.status(404); return err('Code not found or expired') }
    return ok({ decision })
  })
}
