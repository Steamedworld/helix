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

export const NATIVE_API_VERSION = 1

export async function nativeAuthRoutes(app: FastifyInstance, opts: { db: DrizzleDB }) {
  const { db } = opts
  const requireAuth = makeRequireAuth(db)
  // Computed once so unknown-user logins cost the same as wrong-password logins.
  const DUMMY_HASH = await hashPassword(crypto.randomUUID())
  const loginByAccount = new Throttle(8, 5 * 60 * 1000)
  const loginByIp = new Throttle(40, 5 * 60 * 1000)
  const refreshByIp = new Throttle(120, 5 * 60 * 1000)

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
}
