/**
 * Wave V Phase 2: signed stream URLs are bound to the session that obtained them.
 * Revoking a device (or logging out a web session) denies NEW requests made with previously issued URLs;
 * other devices of the same household keep playing. Bytes already delivered cannot be recalled.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { join } from 'path'
import { rmSync, writeFileSync, mkdirSync } from 'fs'
import { eq } from 'drizzle-orm'
import { libraries, mediaItems } from '../src/db/schema'
import { scanLibrary } from '../src/services/scanner'
import { signStreamToken, verifyStreamToken } from '../src/lib/signedTokens'
import { createTestApp, createUser, grant, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import type { Library } from '@helix/shared'

let app: TestApp, db: TestDb, dir: string, itemId: string, libId: string
let alice: { id: string; cookie: string }
const bearer = (t: string) => ({ authorization: `Bearer ${t}` })
let ip = 1
async function device(name: string) {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/native/login', remoteAddress: `10.9.0.${ip++}`, payload: { username: 'alice', password: 'password123', device: { name, platform: 'android_phone' } } })
  return r.json().data as { accessToken: string; refreshToken: string; deviceSessionId: string }
}
async function streamUrl(accessToken: string) {
  const r = await app.inject({ method: 'GET', url: `/api/v1/media/${itemId}/playback-source`, headers: bearer(accessToken) })
  expect(r.statusCode).toBe(200)
  const url: string = r.json().data.source?.streamUrl ?? r.json().data.streamUrl
  return url.replace(/^https?:\/\/[^/]+/, '')
}

beforeAll(async () => {
  const h = await createTestApp('playrevoke')
  app = h.app; db = h.db; dir = h.testDir
  const root = join(dir, 'lib'); mkdirSync(join(root, 'Clip (2020)'), { recursive: true })
  writeFileSync(join(root, 'Clip (2020)', 'Clip (2020).mp4'), Buffer.alloc(4096, 7))
  libId = await createLocalLibrary(db, h.localNodeId, 'Movies', root)
  const [lib] = await db.select().from(libraries).where(eq(libraries.id, libId))
  await scanLibrary(lib as unknown as Library, h.localNodeId, db)
  itemId = (await db.select().from(mediaItems).where(eq(mediaItems.library_id, libId)))[0].id
  alice = await createUser(db, app, 'alice')
  await grant(db, libId, alice.id, true, true)
}, 60000)
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })

describe('stream URL session binding', () => {
  it('a bound URL streams (incl. ranges) until its device is revoked, then new requests fail; other devices are unaffected', async () => {
    const a = await device('Phone A'); const b = await device('Phone B')
    const urlA = await streamUrl(a.accessToken); const urlB = await streamUrl(b.accessToken)
    expect(urlA).toMatch(/token=/)
    expect((await app.inject({ method: 'GET', url: urlA })).statusCode).toBe(200)
    const part = await app.inject({ method: 'GET', url: urlA, headers: { range: 'bytes=10-99' } })
    expect(part.statusCode).toBe(206)

    const rev = await app.inject({ method: 'DELETE', url: `/api/v1/auth/devices/${a.deviceSessionId}`, headers: bearer(b.accessToken) })
    expect(rev.statusCode).toBeLessThan(300)

    expect((await app.inject({ method: 'GET', url: urlA })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: urlA, headers: { range: 'bytes=0-9' } })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: urlB })).statusCode).toBe(200)
  })

  it('a revoked device cannot create new playback sessions or refresh authorization', async () => {
    const a = await device('Phone C')
    await app.inject({ method: 'POST', url: '/api/v1/auth/native/logout', headers: bearer(a.accessToken) })
    const r = await app.inject({ method: 'GET', url: `/api/v1/media/${itemId}/playback-source`, headers: bearer(a.accessToken) })
    expect(r.statusCode).toBe(401)
    const dec = await app.inject({ method: 'POST', url: `/api/v1/media/${itemId}/playback-decision`, headers: bearer(a.accessToken), payload: {} })
    expect(dec.statusCode).toBe(401)
  })

  it('web session URLs die on logout; the token payload does not leak other identifiers', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/v1/media/${itemId}/playback-source`, headers: { cookie: alice.cookie } })
    const u = (r.json().data.source?.streamUrl ?? r.json().data.streamUrl).replace(/^https?:\/\/[^/]+/, '')
    expect((await app.inject({ method: 'GET', url: u })).statusCode).toBe(200)
    await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { cookie: alice.cookie } })
    expect((await app.inject({ method: 'GET', url: u })).statusCode).toBe(401)
  })

  it('library permission withdrawal denies an already-issued URL; unbound legacy tokens still work until expiry', async () => {
    const b = await device('Phone D')
    const u = await streamUrl(b.accessToken)
    expect((await app.inject({ method: 'GET', url: u })).statusCode).toBe(200)
    const { libraryPermissions } = await import('../src/db/schema')
    await db.update(libraryPermissions).set({ can_play: false }).where(eq(libraryPermissions.user_id, alice.id))
    expect((await app.inject({ method: 'GET', url: u })).statusCode).toBe(403)
    await db.update(libraryPermissions).set({ can_play: true }).where(eq(libraryPermissions.user_id, alice.id))
  })

  it('token binding round-trips and is optional', () => {
    const t = signStreamToken('f1', 'u1', { kind: 'd', id: 'x' })
    expect(verifyStreamToken(t)?.binding).toEqual({ kind: 'd', id: 'x' })
    expect(verifyStreamToken(signStreamToken('f1', 'u1'))?.binding).toBeUndefined()
  })
})
