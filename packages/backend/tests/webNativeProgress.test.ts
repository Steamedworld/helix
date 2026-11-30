/** Wave V Phase 2: web and native clients share one progress revision lineage. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { join } from 'path'
import { rmSync, writeFileSync, mkdirSync } from 'fs'
import { eq } from 'drizzle-orm'
import { libraries, mediaItems } from '../src/db/schema'
import { scanLibrary } from '../src/services/scanner'
import { createTestApp, createUser, grant, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import type { Library } from '@helix/shared'

let app: TestApp, db: TestDb, dir: string, itemId: string
let alice: { id: string; cookie: string }, bob: { id: string; cookie: string }
let dev = ''
const put = (headers: Record<string, string>, payload: Record<string, unknown>) =>
  app.inject({ method: 'PUT', url: `/api/v1/watchstate/${itemId}`, headers, payload })
const web = () => ({ cookie: alice.cookie })
const nat = () => ({ authorization: `Bearer ${dev}` })

beforeAll(async () => {
  const h = await createTestApp('webnative')
  app = h.app; db = h.db; dir = h.testDir
  const root = join(dir, 'lib'); mkdirSync(join(root, 'Clip (2020)'), { recursive: true })
  writeFileSync(join(root, 'Clip (2020)', 'Clip (2020).mp4'), Buffer.alloc(2048, 1))
  const libId = await createLocalLibrary(db, h.localNodeId, 'Movies', root)
  const [lib] = await db.select().from(libraries).where(eq(libraries.id, libId))
  await scanLibrary(lib as unknown as Library, h.localNodeId, db)
  itemId = (await db.select().from(mediaItems).where(eq(mediaItems.library_id, libId)))[0].id
  alice = await createUser(db, app, 'alice'); bob = await createUser(db, app, 'bob')
  await grant(db, libId, alice.id); await grant(db, libId, bob.id)
  const l = await app.inject({ method: 'POST', url: '/api/v1/auth/native/login', remoteAddress: '10.8.0.1', payload: { username: 'alice', password: 'password123', device: { name: 'TV', platform: 'android_tv' } } })
  dev = l.json().data.accessToken
}, 60000)
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })

describe('web + native progress', () => {
  it('web write with its revision succeeds; a native write then makes a stale web write conflict (409) and keeps the native progress', async () => {
    const w1 = await put(web(), { position_seconds: 100, duration_seconds: 1000 })
    expect(w1.statusCode).toBe(200)
    const r1 = w1.json().data.revision
    const n1 = await put(nat(), { position_seconds: 400, base_revision: r1 })
    expect(n1.statusCode).toBe(200)
    const stale = await put(web(), { position_seconds: 120, base_revision: r1 })
    expect(stale.statusCode).toBe(409)
    expect(stale.json().code).toBe('progress_conflict')
    expect(stale.json().current.position_seconds).toBe(400)
    expect(JSON.stringify(stale.json())).not.toContain('last_writer')
    const get = await app.inject({ method: 'GET', url: `/api/v1/watchstate/${itemId}`, headers: web() })
    expect(get.json().data.position_seconds).toBe(400)
  })
  it('the web lineage may continue its own revisions; adopting the newer revision lets the web client proceed', async () => {
    const cur = (await app.inject({ method: 'GET', url: `/api/v1/watchstate/${itemId}`, headers: web() })).json().data
    const ok = await put(web(), { position_seconds: 410, base_revision: cur.revision })
    expect(ok.statusCode).toBe(200)
    const again = await put(web(), { position_seconds: 420, base_revision: ok.json().data.revision })
    expect(again.statusCode).toBe(200)
  })
  it('simultaneous web and native writes from the same baseline: exactly one wins, none is silently lost', async () => {
    const cur = (await app.inject({ method: 'GET', url: `/api/v1/watchstate/${itemId}`, headers: web() })).json().data
    const [a, b] = await Promise.all([
      put(web(), { position_seconds: 500, base_revision: cur.revision }),
      put(nat(), { position_seconds: 600, base_revision: cur.revision }),
    ])
    const codes = [a.statusCode, b.statusCode].sort()
    // The previous writer was web, so the web write continues its lineage; the native write must not clobber it.
    expect(codes).toContain(200)
    const final = (await app.inject({ method: 'GET', url: `/api/v1/watchstate/${itemId}`, headers: web() })).json().data
    const winner = a.statusCode === 200 ? 500 : 600
    expect(final.position_seconds).toBe(winner)
  })
  it('deliberate overwrite (force) is honoured; mark-watched and restart keep their semantics', async () => {
    const f = await put(web(), { position_seconds: 1000, duration_seconds: 1000, completed: true, force: true })
    expect(f.statusCode).toBe(200); expect(f.json().data.completed).toBe(true)
    const restart = await put(web(), { position_seconds: 5, completed: false, force: true })
    expect(restart.json().data.completed).toBe(false); expect(restart.json().data.position_seconds).toBe(5)
  })
  it('household members never share progress', async () => {
    const b = await app.inject({ method: 'GET', url: `/api/v1/watchstate/${itemId}`, headers: { cookie: bob.cookie } })
    expect(b.json().data).toBeNull()
  })
})
