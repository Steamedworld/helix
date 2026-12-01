/** Wave VI Phase 4B: credential scopes stay distinct — playback URL, API bearer, download lease, cast grant. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { join } from 'path'
import { rmSync, writeFileSync, mkdirSync } from 'fs'
import { eq } from 'drizzle-orm'
import { libraries, mediaItems } from '../src/db/schema'
import { scanLibrary } from '../src/services/scanner'
import { signStreamToken } from '../src/lib/signedTokens'
import { createTestApp, createUser, grant, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import type { Library } from '@helix/shared'

let app: TestApp, db: TestDb, dir: string, itemId: string, libId: string, adminCookie: string
const bearer = (t: string) => ({ authorization: `Bearer ${t}` })
let dev: { accessToken: string; deviceSessionId: string }, userId: string

beforeAll(async () => {
  const h = await createTestApp('authscopes'); app = h.app; db = h.db; dir = h.testDir; adminCookie = h.adminCookie
  const root = join(dir, 'lib'); mkdirSync(join(root, 'Clip (2020)'), { recursive: true })
  writeFileSync(join(root, 'Clip (2020)', 'Clip (2020).mp4'), Buffer.alloc(4096, 7))
  libId = await createLocalLibrary(db, h.localNodeId, 'Movies', root)
  const [lib] = await db.select().from(libraries).where(eq(libraries.id, libId))
  await scanLibrary(lib as unknown as Library, h.localNodeId, db)
  const item = (await db.select().from(mediaItems).where(eq(mediaItems.library_id, libId)))[0]; itemId = item.id
  const u = await createUser(db, app, 'alice'); userId = u.id
  await grant(db, libId, u.id, true, true)
  await app.inject({ method: 'PUT', url: `/api/v1/libraries/${libId}/permissions/${u.id}`, headers: { cookie: adminCookie }, payload: { can_view: true, can_play: true, can_download: true } })
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/native/login', remoteAddress: '10.20.0.1', payload: { username: 'alice', password: 'password123', device: { name: 'Phone', platform: 'android_phone' } } })
  dev = r.json().data
}, 60000)
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })

describe('credential scopes', () => {
  it('a stream token is not an API credential', async () => {
    const [f] = await db.select().from((await import('../src/db/schema')).mediaFiles).limit(1)
    const tok = signStreamToken(f.id, userId, { kind: 'd', id: dev.deviceSessionId }, 300)
    const r = await app.inject({ method: 'GET', url: '/api/v1/downloads', headers: bearer(tok) })
    expect(r.statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: `/api/v1/downloads?token=${tok}` })).statusCode).toBe(401)
  })
  it('a stream token cannot fetch a download lease file, and a lease id alone without the device credential is refused', async () => {
    const a = await app.inject({ method: 'POST', url: '/api/v1/downloads/authorize', headers: bearer(dev.accessToken), payload: { mediaItemId: itemId } })
    expect(a.statusCode).toBe(200)
    const fileUrl: string = a.json().data.fileUrl
    const [f] = await db.select().from((await import('../src/db/schema')).mediaFiles).limit(1)
    const tok = signStreamToken(f.id, userId, { kind: 'd', id: dev.deviceSessionId }, 300)
    expect((await app.inject({ method: 'GET', url: fileUrl, headers: bearer(tok) })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: fileUrl })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: fileUrl, headers: bearer(dev.accessToken) })).statusCode).toBe(200)
  })
  it('an expired stream token is refused', async () => {
    const [f] = await db.select().from((await import('../src/db/schema')).mediaFiles).limit(1)
    const tok = signStreamToken(f.id, userId, { kind: 'd', id: dev.deviceSessionId }, -5)
    expect((await app.inject({ method: 'GET', url: `/api/v1/media/${itemId}/stream?token=${tok}` })).statusCode).toBeGreaterThanOrEqual(401)
  })
  it('a cast grant for one file does not open another item\'s file', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/cast/external-grant', headers: bearer(dev.accessToken), payload: { mediaItemId: itemId } })
    expect(r.statusCode).toBe(200)
    const url: string = r.json().data.url
    const other = url.replace(/\/files\/[^/?]+/, '/files/00000000-0000-0000-0000-000000000000').replace(/\/media\/[^/?]+\//, '/media/00000000-0000-0000-0000-000000000000/')
    if (other !== url) expect((await app.inject({ method: 'GET', url: other })).statusCode).toBeGreaterThanOrEqual(400)
  })
})
