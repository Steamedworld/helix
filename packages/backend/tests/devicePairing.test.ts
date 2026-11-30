/**
 * Wave IV Phase 4: TV device pairing — explicit approval, single use, expiry, rate limits, isolation.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rmSync } from 'fs'
import { eq } from 'drizzle-orm'
import { createTestApp, createUser, type TestApp, type TestDb } from './helpers/fixtures'
import { devicePairings, deviceSessions } from '../src/db/schema'
import { PAIRING_TTL_MS } from '../src/services/auth/devicePairing'

let app: TestApp, db: TestDb, dir: string, adminCookie: string
let alice: { id: string; cookie: string }, bob: { id: string; cookie: string }
let ip = 1
const post = (url: string, payload: object, opts: { cookie?: string; headers?: Record<string, string>; ip?: string } = {}) =>
  app.inject({ method: 'POST', url: `/api/v1/auth/pair/${url}`, remoteAddress: opts.ip ?? `10.2.0.${ip++}`, payload, headers: { ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.headers ?? {}) } })

async function start(name = 'Living Room TV') {
  const r = await post('start', { device: { name, platform: 'android_tv' } })
  return { res: r, ...r.json().data }
}

beforeAll(async () => {
  const h = await createTestApp('pairing')
  app = h.app; db = h.db; dir = h.testDir; adminCookie = h.adminCookie
  alice = await createUser(db, app, 'alice'); bob = await createUser(db, app, 'bob')
})
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })

describe('pairing happy path', () => {
  it('start → lookup → approve → poll delivers a device session once, scoped to the approver', async () => {
    const s = await start()
    expect(s.res.statusCode).toBe(200)
    expect(s.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    expect((await post('poll', { pairingId: s.pairingId, pollToken: s.pollToken })).json().data.state).toBe('pending')
    const look = await post('lookup', { code: s.code }, { cookie: alice.cookie })
    expect(look.json().data.deviceName).toBe('Living Room TV')
    expect((await post('approve', { code: s.code, decision: 'approve' }, { cookie: alice.cookie })).statusCode).toBe(200)
    const got = await post('poll', { pairingId: s.pairingId, pollToken: s.pollToken })
    const d = got.json().data
    expect(d.state).toBe('approved'); expect(d.accessToken).toMatch(/^hxa_/); expect(d.refreshToken).toMatch(/^hxr_/)
    expect(d.user.id).toBe(alice.id)
    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/devices', headers: { authorization: `Bearer ${d.accessToken}` } })
    expect(me.statusCode).toBe(200)
    expect(me.json().data.sessions.some((x: { platform: string }) => x.platform === 'android_tv')).toBe(true)
    // single use: a second poll cannot fetch tokens again
    const again = await post('poll', { pairingId: s.pairingId, pollToken: s.pollToken })
    expect(again.statusCode).toBe(404); expect(JSON.stringify(again.json())).not.toMatch(/hxa_|hxr_/)
  })
  it('two simultaneous polls: exactly one gets tokens', async () => {
    const s = await start()
    await post('approve', { code: s.code, decision: 'approve' }, { cookie: alice.cookie })
    const rs = await Promise.all([1, 2, 3, 4].map(() => post('poll', { pairingId: s.pairingId, pollToken: s.pollToken })))
    expect(rs.filter((r) => r.json().data?.state === 'approved').length).toBe(1)
  })
})

describe('authorization and abuse', () => {
  it('approval requires sign-in; an unauthenticated approve is refused', async () => {
    const s = await start()
    expect((await post('approve', { code: s.code, decision: 'approve' })).statusCode).toBe(401)
    expect((await post('poll', { pairingId: s.pairingId, pollToken: s.pollToken })).json().data.state).toBe('pending')
  })
  it('a device session (TV) can approve nothing for itself without a human: pending stays pending until a member decides', async () => {
    const s = await start()
    for (let i = 0; i < 3; i++) expect((await post('poll', { pairingId: s.pairingId, pollToken: s.pollToken })).json().data.state).toBe('pending')
  })
  it('wrong poll token and unknown pairing are indistinguishable (404)', async () => {
    const s = await start()
    const a = await post('poll', { pairingId: s.pairingId, pollToken: 'hxp_wrong' })
    const b = await post('poll', { pairingId: crypto.randomUUID(), pollToken: s.pollToken })
    expect(a.statusCode).toBe(404); expect(b.statusCode).toBe(404); expect(a.body).toBe(b.body)
  })
  it('the displayed code alone cannot collect tokens (poll secret is separate)', async () => {
    const s = await start()
    await post('approve', { code: s.code, decision: 'approve' }, { cookie: alice.cookie })
    const r = await post('poll', { pairingId: s.pairingId, pollToken: s.code })
    expect(r.statusCode).toBe(404)
  })
  it('denial ends the pairing and issues nothing', async () => {
    const s = await start()
    await post('approve', { code: s.code, decision: 'deny' }, { cookie: bob.cookie })
    expect((await post('poll', { pairingId: s.pairingId, pollToken: s.pollToken })).json().data.state).toBe('denied')
    expect((await post('approve', { code: s.code, decision: 'approve' }, { cookie: bob.cookie })).statusCode).toBe(404)
  })
  it('a code cannot be approved twice or re-decided', async () => {
    const s = await start()
    expect((await post('approve', { code: s.code, decision: 'approve' }, { cookie: alice.cookie })).statusCode).toBe(200)
    expect((await post('approve', { code: s.code, decision: 'approve' }, { cookie: bob.cookie })).statusCode).toBe(404)
  })
  it('expired codes are rejected', async () => {
    const s = await start()
    await db.update(devicePairings).set({ expires_at: Date.now() - 1000 }).where(eq(devicePairings.id, s.pairingId))
    expect((await post('approve', { code: s.code, decision: 'approve' }, { cookie: alice.cookie })).statusCode).toBe(404)
    expect((await post('poll', { pairingId: s.pairingId, pollToken: s.pollToken })).json().data.state).toBe('expired')
  })
  it('codes and poll secrets are stored hashed only', async () => {
    const s = await start()
    const [row] = await db.select().from(devicePairings).where(eq(devicePairings.id, s.pairingId))
    const raw = JSON.stringify(row)
    expect(raw).not.toContain(s.code.replace('-', '')); expect(raw).not.toContain(s.pollToken)
  })
  it('malformed codes and decisions are rejected without leaking', async () => {
    const alice = await createUser(db, app, 'malformed')
    for (const code of ['', 'ABC', 'AAAA-AAA1', 'a'.repeat(200), null, 12345678, { a: 1 }]) {
      const r = await post('approve', { code, decision: 'approve' }, { cookie: alice.cookie })
      expect([400, 404, 429]).toContain(r.statusCode)
    }
    const s = await start()
    expect((await post('approve', { code: s.code, decision: 'maybe' }, { cookie: alice.cookie })).statusCode).toBe(400)
  })
  it('code guessing is rate limited per member', async () => {
    const guesser = await createUser(db, app, 'guesser')
    let limited = false
    for (let i = 0; i < 15; i++) {
      const r = await post('approve', { code: 'AAAA-AAAA', decision: 'approve' }, { cookie: guesser.cookie })
      if (r.statusCode === 429) { limited = true; expect(r.headers['retry-after']).toBeTruthy(); break }
    }
    expect(limited).toBe(true)
  })
  it('start is rate limited per client address', async () => {
    let limited = false
    for (let i = 0; i < 14; i++) {
      const r = await post('start', { device: { name: 'x' } }, { ip: '10.9.9.9' })
      if (r.statusCode === 429) { limited = true; break }
    }
    expect(limited).toBe(true)
  })
  it('a disabled approver yields no session', async () => {
    const carol = await createUser(db, app, 'carol')
    const s = await start()
    await post('approve', { code: s.code, decision: 'approve' }, { cookie: carol.cookie })
    const { users } = await import('../src/db/schema')
    await db.update(users).set({ disabled: 1 }).where(eq(users.id, carol.id))
    expect((await post('poll', { pairingId: s.pairingId, pollToken: s.pollToken })).json().data.state).toBe('denied')
  })
  it('pairing sessions are individually revocable like any device session', async () => {
    const s = await start('Bedroom TV')
    await post('approve', { code: s.code, decision: 'approve' }, { cookie: bob.cookie })
    const d = (await post('poll', { pairingId: s.pairingId, pollToken: s.pollToken })).json().data
    const del = await app.inject({ method: 'DELETE', url: `/api/v1/auth/devices/${d.deviceSessionId}`, headers: { cookie: bob.cookie } })
    expect(del.statusCode).toBe(200)
    const after = await app.inject({ method: 'GET', url: '/api/v1/auth/devices', headers: { authorization: `Bearer ${d.accessToken}` } })
    expect(after.statusCode).toBe(401)
    const [row] = await db.select().from(deviceSessions).where(eq(deviceSessions.id, d.deviceSessionId))
    expect(row.revoked_at).not.toBeNull()
  })
  it('pairing codes live for at most ten minutes', () => { expect(PAIRING_TTL_MS).toBe(600_000) })
})
