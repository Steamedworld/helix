/**
 * Wave IV Phase 5: cross-device progress continuity — no silent stale overwrite, concurrent writers,
 * explicit force, legacy compatibility, household isolation.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { rmSync } from 'fs'
import { createTestApp, createUser, createLocalLibrary, grant, type TestApp, type TestDb } from './helpers/fixtures'
import { mediaItems } from '../src/db/schema'

let app: TestApp, db: TestDb, dir: string, itemId: string
let alice: { id: string; cookie: string }, bob: { id: string; cookie: string }
let ip = 1
const bearer = (t: string) => ({ authorization: `Bearer ${t}` })

async function device(username: string, name: string, platform: string) {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/native/login', remoteAddress: `10.5.0.${ip++}`, payload: { username, password: 'password123', device: { name, platform } } })
  return r.json().data.accessToken as string
}
const put = (token: string, body: object, id = itemId) => app.inject({ method: 'PUT', url: `/api/v1/watchstate/${id}`, headers: bearer(token), payload: body })
const get = (token: string, id = itemId) => app.inject({ method: 'GET', url: `/api/v1/watchstate/${id}`, headers: bearer(token) })

let phone: string, tv: string
beforeAll(async () => {
  const h = await createTestApp('continuity')
  app = h.app; db = h.db; dir = h.testDir
  alice = await createUser(db, app, 'alice'); bob = await createUser(db, app, 'bob')
  const lib = await createLocalLibrary(db, h.localNodeId, 'Movies', `${dir}/movies`)
  await grant(db, lib, alice.id); await grant(db, lib, bob.id)
  itemId = crypto.randomUUID(); const now = new Date().toISOString()
  await db.insert(mediaItems).values({ id: itemId, library_id: lib, kind: 'movie', title: 'M', sort_title: 'm', year: 2020, metadata_status: 'local', metadata_source: 'filename', created_at: now, updated_at: now })
  phone = await device('alice', 'Phone', 'android_phone'); tv = await device('alice', 'TV', 'android_tv')
})
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })

describe('continuity', () => {
  it('a stale device cannot silently rewind progress another device moved forward', async () => {
    const first = (await put(phone, { position_seconds: 100, duration_seconds: 1000, base_revision: 0 })).json().data
    expect(first.revision).toBe(1)
    // The TV picks up from the phone and watches on to 600 s.
    const seen = (await get(tv)).json().data.revision
    const tvWrite = await put(tv, { position_seconds: 600, duration_seconds: 1000, base_revision: seen })
    expect(tvWrite.statusCode).toBe(200)
    // The phone, still on its old revision, tries to write 130 s: refused with the current state.
    const stale = await put(phone, { position_seconds: 130, duration_seconds: 1000, base_revision: first.revision })
    expect(stale.statusCode).toBe(409)
    expect(stale.json().code).toBe('progress_conflict'); expect(stale.json().current.position_seconds).toBe(600)
    expect((await get(phone)).json().data.position_seconds).toBe(600)
  })
  it('the device that wrote the current revision can keep writing without conflict', async () => {
    let rev = (await get(tv)).json().data.revision
    for (const pos of [610, 620, 630]) {
      const r = await put(tv, { position_seconds: pos, duration_seconds: 1000, base_revision: rev }); expect(r.statusCode).toBe(200); rev = r.json().data.revision
    }
    // even a stale base revision from the same writer lineage is its own continuation
    expect((await put(tv, { position_seconds: 640, duration_seconds: 1000, base_revision: rev - 2 })).statusCode).toBe(200)
  })
  it('after adopting the other device’s state the phone continues normally', async () => {
    const cur = (await get(phone)).json().data
    const r = await put(phone, { position_seconds: cur.position_seconds + 5, duration_seconds: 1000, base_revision: cur.revision })
    expect(r.statusCode).toBe(200)
  })
  it('force is an explicit, deliberate overwrite (restart from the beginning)', async () => {
    const r = await put(phone, { position_seconds: 0, duration_seconds: 1000, base_revision: 0, force: true })
    expect(r.statusCode).toBe(200); expect(r.json().data.position_seconds).toBe(0)
  })
  it('concurrent writers on the same base: exactly one wins, the rest are told', async () => {
    const cur = (await get(phone)).json().data
    const t3 = await device('alice', 'Bedroom TV', 'android_tv'); const t4 = await device('alice', 'Den TV', 'android_tv')
    const rs = await Promise.all([tv, t3, t4].map((t, i) => put(t, { position_seconds: 50 + i, duration_seconds: 1000, base_revision: cur.revision })))
    expect(rs.filter((r) => r.statusCode === 200).length).toBe(1)
    expect(rs.filter((r) => r.statusCode === 409).length).toBe(2)
  })
  it('legacy clients (no base_revision) keep last-write-wins, so web is unaffected', async () => {
    const r1 = await put(phone, { position_seconds: 11, duration_seconds: 1000 }); expect(r1.statusCode).toBe(200)
    const r2 = await app.inject({ method: 'PUT', url: `/api/v1/watchstate/${itemId}`, headers: { cookie: alice.cookie }, payload: { position_seconds: 22, duration_seconds: 1000 } })
    expect(r2.statusCode).toBe(200); expect(r2.json().data.position_seconds).toBe(22)
  })
  it('web and native writers are distinct lineages', async () => {
    const webRev = (await app.inject({ method: 'GET', url: `/api/v1/watchstate/${itemId}`, headers: { cookie: alice.cookie } })).json().data.revision
    const r = await put(phone, { position_seconds: 33, duration_seconds: 1000, base_revision: webRev - 1 })
    expect(r.statusCode).toBe(409)
  })
  it('progress is per household member: bob never sees or conflicts with alice', async () => {
    const bobTv = await device('bob', 'Bob TV', 'android_tv')
    expect((await get(bobTv)).json().data).toBeNull()
    const r = await put(bobTv, { position_seconds: 5, duration_seconds: 1000, base_revision: 0 }); expect(r.statusCode).toBe(200)
    expect((await get(phone)).json().data.position_seconds).not.toBe(5)
  })
  it('a conflict response contains only the caller’s own state', async () => {
    const r = await put(phone, { position_seconds: 1, duration_seconds: 1000, base_revision: 0 })
    expect(r.statusCode).toBe(409)
    const cur = r.json().current
    expect(cur.user_id).toBe(alice.id)
    expect(JSON.stringify(r.json())).not.toMatch(/hxa_|hxr_|dev:|last_writer/)
  })
})
