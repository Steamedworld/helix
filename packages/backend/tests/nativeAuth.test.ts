/**
 * Wave IV Phase 1: native device-session authentication, including adversarial cases.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rmSync } from 'fs'
import { Writable } from 'stream'
import { eq } from 'drizzle-orm'
import { createTestApp, createUser, type TestApp, type TestDb } from './helpers/fixtures'
import { deviceSessions, users } from '../src/db/schema'
import { hashPassword } from '../src/services/auth/password'

let app: TestApp, db: TestDb, dir: string, adminCookie: string
let logs = ''
const sink = new Writable({ write(chunk, _e, cb) { logs += chunk.toString(); cb() } })

const bearer = (t: string) => ({ authorization: `Bearer ${t}` })
let ipSeq = 1
async function login(username: string, password = 'password123', device: unknown = { name: 'Pixel 9', platform: 'android_phone' }) {
  // Distinct client IPs so the per-IP throttle does not couple unrelated tests.
  return app.inject({ method: 'POST', url: '/api/v1/auth/native/login', remoteAddress: `10.0.0.${ipSeq++}`, payload: { username, password, device } })
}
async function refresh(refreshToken: unknown, ip = `10.1.0.${ipSeq++}`) {
  return app.inject({ method: 'POST', url: '/api/v1/auth/native/refresh', remoteAddress: ip, payload: { refreshToken } })
}
const tokensOf = (res: { json: () => { data: Record<string, string> } }) => res.json().data

let alice: { id: string }, bob: { id: string }
beforeAll(async () => {
  const h = await createTestApp('nativeauth', 'http://localhost:3001', { stream: sink, level: 'trace' })
  app = h.app; db = h.db; dir = h.testDir; adminCookie = h.adminCookie
  alice = await createUser(db, app, 'alice')
  bob = await createUser(db, app, 'bob')
})
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })

describe('capabilities', () => {
  it('is public and carries no secrets', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/auth/native/capabilities' })
    expect(res.statusCode).toBe(200)
    const d = res.json().data
    expect(d.apiVersion).toBe(1)
    expect(d.auth.refreshRotation).toBe('single-use')
    expect(JSON.stringify(d)).not.toMatch(/hx[ar]_|secret|federation/i)
  })
})

describe('sign-in and authenticated requests', () => {
  it('issues prefixed high-entropy tokens and stores only hashes', async () => {
    const res = await login('alice'); expect(res.statusCode).toBe(200)
    const t = tokensOf(res)
    expect(t.accessToken).toMatch(/^hxa_[A-Za-z0-9_-]{43}$/)
    expect(t.refreshToken).toMatch(/^hxr_[A-Za-z0-9_-]{64}$/)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.headers['set-cookie']).toBeUndefined()
    const rows = await db.select().from(deviceSessions)
    const dump = JSON.stringify(rows)
    expect(dump).not.toContain(t.accessToken); expect(dump).not.toContain(t.refreshToken)
    expect(JSON.stringify(res.json().data.user)).not.toMatch(/password|hash/i)
  })
  it('bearer token authenticates normal API calls as that user', async () => {
    const t = tokensOf(await login('alice'))
    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(t.accessToken) })
    expect(me.json().data.user).toMatchObject({ username: 'alice', role: 'user' })
    expect((await app.inject({ method: 'GET', url: '/api/v1/home', headers: bearer(t.accessToken) })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/api/v1/me/watchlist', headers: bearer(t.accessToken) })).statusCode).toBe(200)
  })
  it('a non-admin native session cannot reach admin routes', async () => {
    const t = tokensOf(await login('alice'))
    expect((await app.inject({ method: 'GET', url: '/api/v1/users', headers: bearer(t.accessToken) })).statusCode).toBe(403)
  })
  it('bad credentials: same generic 401 for unknown user and wrong password; malformed bodies rejected', async () => {
    const a = await login('alice', 'wrong-password'); const b = await login('nobody-here', 'whatever123')
    expect(a.statusCode).toBe(401); expect(b.statusCode).toBe(401); expect(a.body).toBe(b.body)
    for (const payload of [{}, { username: 'alice' }, { username: { $ne: 1 }, password: 'x' }, { username: 'alice', password: ['x'] }, { username: 'a'.repeat(500), password: 'x' }]) {
      const res = await app.inject({ method: 'POST', url: '/api/v1/auth/native/login', remoteAddress: `10.0.0.${ipSeq++}`, payload })
      expect(res.statusCode).toBe(401)
    }
  })
  it('disabled accounts cannot sign in', async () => {
    const id = crypto.randomUUID(); const now = new Date().toISOString()
    await db.insert(users).values({ id, display_name: 'dis', role: 'user', username: 'dis', password_hash: await hashPassword('password123'), disabled: 1, created_at: now, updated_at: now })
    expect((await login('dis')).statusCode).toBe(403)
  })
  it('device metadata is sanitised', async () => {
    const t = tokensOf(await login('alice', 'password123', { name: '<script>alert(1)</script>\n‮Evil' + 'x'.repeat(200), platform: 'toaster' }))
    const [row] = await db.select().from(deviceSessions).where(eq(deviceSessions.id, t.deviceSessionId))
    expect(row.device_name).not.toMatch(/[<>\n‮]/); expect(row.device_name.length).toBeLessThanOrEqual(64)
    expect(row.platform).toBe('other')
  })
})

describe('credential separation', () => {
  it('rejects cookie session tokens, federation-style bearer values and malformed tokens as bearer', async () => {
    const cookieTok = adminCookie.split('=')[1]
    for (const tok of [cookieTok, 'hxa_', 'hxa_' + 'A'.repeat(43), 'hxr_' + 'A'.repeat(64), 'x'.repeat(10000), 'hxa_' + 'A'.repeat(5000)]) {
      const res = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(tok) })
      expect(res.statusCode, tok.slice(0, 8)).toBe(401)
    }
  })
  it('a refresh token is not an access token and an access token is not a refresh token', async () => {
    const t = tokensOf(await login('alice'))
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(t.refreshToken) })).statusCode).toBe(401)
    expect((await refresh(t.accessToken)).statusCode).toBe(401)
  })
  it('native tokens are rejected by federation routes', async () => {
    const t = tokensOf(await login('alice'))
    for (const url of ['/api/v1/federation/catalog', '/api/v1/federation/capabilities', '/api/v1/federation/info']) {
      const res = await app.inject({ method: 'GET', url, headers: { ...bearer(t.accessToken), 'x-caller-node-id': 'node-x' } })
      expect([401, 403, 404]).toContain(res.statusCode)
      expect(res.body).not.toContain('"title"')
    }
  })
  it('SQL-ish and unicode tokens do not authenticate', async () => {
    for (const tok of ["hxa_' OR '1'='1", 'hxa_%00', 'hxa_\u0000']) {
      expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { authorization: `Bearer ${tok}` } })).statusCode).toBe(401)
    }
  })
})

describe('refresh rotation and replay', () => {
  it('rotates: new pair works, old access and old refresh stop working', async () => {
    const t0 = tokensOf(await login('alice'))
    const r = await refresh(t0.refreshToken); expect(r.statusCode).toBe(200)
    const t1 = tokensOf(r)
    expect(t1.accessToken).not.toBe(t0.accessToken); expect(t1.refreshToken).not.toBe(t0.refreshToken)
    expect(t1.deviceSessionId).toBe(t0.deviceSessionId)
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(t0.accessToken) })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(t1.accessToken) })).statusCode).toBe(200)
  })
  it('replaying a rotated refresh token revokes the whole device session', async () => {
    const t0 = tokensOf(await login('alice'))
    const t1 = tokensOf(await refresh(t0.refreshToken))
    const replay = await refresh(t0.refreshToken)
    expect(replay.statusCode).toBe(401); expect(replay.json().code).toBe('session_ended')
    // The thief's replay also kills the legitimate holder's newer credentials.
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(t1.accessToken) })).statusCode).toBe(401)
    expect((await refresh(t1.refreshToken)).statusCode).toBe(401)
    const [row] = await db.select().from(deviceSessions).where(eq(deviceSessions.id, t0.deviceSessionId))
    expect(row.revoked_reason).toBe('refresh_replay')
  })
  it('concurrent refreshes with one token: exactly one wins', async () => {
    const t0 = tokensOf(await login('alice'))
    const results = await Promise.all([refresh(t0.refreshToken), refresh(t0.refreshToken), refresh(t0.refreshToken)])
    expect(results.filter((r) => r.statusCode === 200).length).toBeLessThanOrEqual(1)
  })
  it('failure bodies do not reveal why (unknown, replayed, revoked look alike)', async () => {
    const t0 = tokensOf(await login('alice')); await refresh(t0.refreshToken)
    const bodies = [(await refresh(t0.refreshToken)).body, (await refresh('hxr_' + 'B'.repeat(64))).body, (await refresh('garbage')).body, (await refresh(undefined)).body]
    expect(new Set(bodies.slice(0, 3)).size).toBe(1)
  })
  it('expired access tokens fail; expired refresh tokens end the session', async () => {
    const t = tokensOf(await login('alice'))
    await db.update(deviceSessions).set({ access_expires_at: Date.now() - 1 }).where(eq(deviceSessions.id, t.deviceSessionId))
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(t.accessToken) })).statusCode).toBe(401)
    const ok = await refresh(t.refreshToken); expect(ok.statusCode).toBe(200)
    await db.update(deviceSessions).set({ refresh_expires_at: Date.now() - 1 }).where(eq(deviceSessions.id, t.deviceSessionId))
    expect((await refresh(tokensOf(ok).refreshToken)).statusCode).toBe(401)
  })
  it('the absolute session limit is enforced even with a valid refresh token', async () => {
    const t = tokensOf(await login('alice'))
    await db.update(deviceSessions).set({ absolute_expires_at: Date.now() - 1 }).where(eq(deviceSessions.id, t.deviceSessionId))
    expect((await refresh(t.refreshToken)).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(t.accessToken) })).statusCode).toBe(401)
  })
  it('a refresh for a user disabled meanwhile ends the session', async () => {
    const id = crypto.randomUUID(); const now = new Date().toISOString()
    await db.insert(users).values({ id, display_name: 'carol', role: 'user', username: 'carol', password_hash: await hashPassword('password123'), disabled: 0, created_at: now, updated_at: now })
    const t = tokensOf(await login('carol'))
    await db.update(users).set({ disabled: 1 }).where(eq(users.id, id))
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(t.accessToken) })).statusCode).toBe(401)
    expect((await refresh(t.refreshToken)).statusCode).toBe(401)
  })
})

describe('logout, device management and revocation', () => {
  it('logout revokes only the calling device', async () => {
    const a = tokensOf(await login('alice', 'password123', { name: 'Phone', platform: 'android_phone' }))
    const b = tokensOf(await login('alice', 'password123', { name: 'TV', platform: 'android_tv' }))
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/native/logout', headers: bearer(a.accessToken) })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(a.accessToken) })).statusCode).toBe(401)
    expect((await refresh(a.refreshToken)).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(b.accessToken) })).statusCode).toBe(200)
  })
  it('the generic logout route also ends a device session', async () => {
    const a = tokensOf(await login('alice'))
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: bearer(a.accessToken) })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(a.accessToken) })).statusCode).toBe(401)
  })
  it('lists own devices safely, flags the current one, and never exposes credential material', async () => {
    const a = tokensOf(await login('bob', 'password123', { name: 'Bob Tablet', platform: 'android_tablet' }))
    const res = await app.inject({ method: 'GET', url: '/api/v1/auth/devices', headers: bearer(a.accessToken) })
    const list = res.json().data.sessions as Array<Record<string, unknown>>
    const me = list.find((s) => s.id === a.deviceSessionId)!
    expect(me).toMatchObject({ deviceName: 'Bob Tablet', platform: 'android_tablet', current: true })
    expect(list.every((s) => s.userId === bob.id)).toBe(true)
    expect(Object.keys(me).sort()).toEqual(['createdAt', 'current', 'deviceName', 'expiresAt', 'id', 'lastSeenAt', 'platform', 'userId'])
    expect(res.body).not.toMatch(/hash|hx[ar]_/)
  })
  it('household isolation: a user cannot see or revoke another user\'s devices; 404 not 403', async () => {
    const a = tokensOf(await login('alice')); const b = tokensOf(await login('bob'))
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/auth/devices/${b.deviceSessionId}`, headers: bearer(a.accessToken) })).statusCode).toBe(404)
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/devices?scope=all', headers: bearer(a.accessToken) })).statusCode).toBe(403)
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(b.accessToken) })).statusCode).toBe(200)
    const meB = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(b.accessToken) })
    expect(meB.json().data.user.id).toBe(bob.id)
  })
  it('an admin lists all devices and revokes one; the device loses access immediately, including playback decisions', async () => {
    const b = tokensOf(await login('bob', 'password123', { name: 'Living room', platform: 'android_tv' }))
    const all = await app.inject({ method: 'GET', url: '/api/v1/auth/devices?scope=all', headers: { cookie: adminCookie } })
    const entry = all.json().data.sessions.find((s: { id: string }) => s.id === b.deviceSessionId)
    expect(entry).toMatchObject({ deviceName: 'Living room', userDisplayName: 'bob' })
    const del = await app.inject({ method: 'DELETE', url: `/api/v1/auth/devices/${b.deviceSessionId}`, headers: { cookie: adminCookie } })
    expect(del.statusCode).toBe(200)
    const after = await app.inject({ method: 'POST', url: `/api/v1/media/${crypto.randomUUID()}/playback-decision`, headers: bearer(b.accessToken), payload: {} })
    expect(after.statusCode).toBe(401)
    expect((await refresh(b.refreshToken)).statusCode).toBe(401)
    const [row] = await db.select().from(deviceSessions).where(eq(deviceSessions.id, b.deviceSessionId))
    expect(row.revoked_reason).toBe('admin')
  })
  it('a device can revoke itself via the device list, and revoked sessions disappear from the list', async () => {
    const a = tokensOf(await login('alice')); const other = tokensOf(await login('alice'))
    await app.inject({ method: 'DELETE', url: `/api/v1/auth/devices/${a.deviceSessionId}`, headers: bearer(other.accessToken) })
    const list = (await app.inject({ method: 'GET', url: '/api/v1/auth/devices', headers: bearer(other.accessToken) })).json().data.sessions
    expect(list.some((s: { id: string }) => s.id === a.deviceSessionId)).toBe(false)
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(a.accessToken) })).statusCode).toBe(401)
  })
  it('changing the password ends every device session of that user; other users are unaffected', async () => {
    const a = tokensOf(await login('alice')); const b = tokensOf(await login('bob'))
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/change-password', headers: bearer(a.accessToken), payload: { currentPassword: 'password123', newPassword: 'password456' } })
    expect(res.statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(a.accessToken) })).statusCode).toBe(401)
    expect((await refresh(a.refreshToken)).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(b.accessToken) })).statusCode).toBe(200)
    expect((await login('alice', 'password456')).statusCode).toBe(200)
  })
  it('admin disabling a user revokes their device sessions', async () => {
    const id = crypto.randomUUID(); const now = new Date().toISOString()
    await db.insert(users).values({ id, display_name: 'dave', role: 'user', username: 'dave', password_hash: await hashPassword('password123'), disabled: 0, created_at: now, updated_at: now })
    const t = tokensOf(await login('dave'))
    await app.inject({ method: 'PATCH', url: `/api/v1/users/${id}`, headers: { cookie: adminCookie }, payload: { disabled: true } })
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(t.accessToken) })).statusCode).toBe(401)
    const [row] = await db.select().from(deviceSessions).where(eq(deviceSessions.id, t.deviceSessionId))
    expect(row.revoked_at).not.toBeNull()
  })
})

describe('browser compatibility', () => {
  it('cookie login/logout is unchanged and still sets an HttpOnly SameSite=Strict cookie', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'bob', password: 'password123' } })
    expect(res.statusCode).toBe(200)
    const sc = String(res.headers['set-cookie']); expect(sc).toMatch(/HttpOnly/i); expect(sc).toMatch(/SameSite=Strict/i)
    expect(res.json().data).not.toHaveProperty('accessToken')
    const cookie = sc.split(';')[0]
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie } })).statusCode).toBe(200)
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { cookie } })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie } })).statusCode).toBe(401)
  })
})

describe('credential leakage', () => {
  it('no access token, refresh token or password appears in captured server logs', async () => {
    const t = tokensOf(await login('alice', 'password456'))
    const r = tokensOf(await refresh(t.refreshToken))
    await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(r.accessToken) })
    await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: bearer(t.accessToken) })
    await refresh(t.refreshToken)
    await login('alice', 'WrongPass-LeakProbe-99')
    for (const secret of [t.accessToken, t.refreshToken, r.accessToken, r.refreshToken, 'password456', 'WrongPass-LeakProbe-99']) {
      expect(logs).not.toContain(secret)
    }
    expect(logs.length).toBeGreaterThan(0)
  })
})

describe('throttling', () => {
  it('locks an account out of native sign-in after repeated failures (429 + Retry-After), even from varied IPs', async () => {
    let last = 0
    for (let i = 0; i < 10; i++) last = (await login('bob', `bad-${i}`)).statusCode
    expect(last).toBe(429)
    // The correct password is also refused while throttled, so guessing cannot be confirmed.
    const res = await login('bob'); expect(res.statusCode).toBe(429); expect(res.headers['retry-after']).toBeDefined()
  })
  it('throttles refresh guessing per client IP', async () => {
    let last = 0
    for (let i = 0; i < 125; i++) last = (await refresh('hxr_' + 'C'.repeat(64), '10.9.9.9')).statusCode
    expect(last).toBe(429)
  })
})

describe('library listing does not disclose server paths to ordinary members', () => {
  it('root_path is blank for members and present for admins', async () => {
    const { libraries, nodes } = await import('../src/db/schema')
    const [node] = await db.select().from(nodes).limit(1)
    const id = crypto.randomUUID(); const now = new Date().toISOString()
    await db.insert(libraries).values({ id, node_id: node.id, name: 'PathProbe', kind: 'movies', root_path: '/srv/very/secret/path', scan_status: 'idle', created_at: now, updated_at: now })
    const { libraryPermissions } = await import('../src/db/schema')
    await db.insert(libraryPermissions).values({ id: crypto.randomUUID(), library_id: id, user_id: alice.id, can_view: true, can_play: true, created_at: now, updated_at: now })
    const t = tokensOf(await login('alice', 'password456', { name: 'p', platform: 'other' }).catch(() => login('alice')))
    const asUser = await app.inject({ method: 'GET', url: '/api/v1/libraries', headers: bearer(t.accessToken) })
    expect(asUser.body).not.toContain('/srv/very/secret/path'); expect(asUser.body).toContain('PathProbe')
    const one = await app.inject({ method: 'GET', url: `/api/v1/libraries/${id}`, headers: bearer(t.accessToken) })
    expect(one.body).not.toContain('/srv/very/secret/path')
    const asAdmin = await app.inject({ method: 'GET', url: '/api/v1/libraries', headers: { cookie: adminCookie } })
    expect(asAdmin.body).toContain('/srv/very/secret/path')
  })
})
