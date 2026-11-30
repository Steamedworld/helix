/**
 * Wave V Phase 3: offline download leases — authorization, lifecycle, revocation, isolation.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { join } from 'path'
import { createHash } from 'crypto'
import { rmSync, writeFileSync, mkdirSync, readFileSync } from 'fs'
import { eq } from 'drizzle-orm'
import { libraries, mediaItems, nodes, downloadLeases, libraryPermissions } from '../src/db/schema'
import { scanLibrary } from '../src/services/scanner'
import { acquireTransferSlot, LEASE_TTL_MS, LEASE_MAX_MS } from '../src/services/downloads'
import { createTestApp, createUser, grant, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import type { Library } from '@helix/shared'

let app: TestApp, db: TestDb, dir: string, adminCookie: string, localNodeId: string
let itemId: string, libId: string, filePath: string, content: Buffer
let alice: { id: string; cookie: string }, bob: { id: string; cookie: string }, carol: { id: string; cookie: string }
let ip = 1
const bearer = (t: string) => ({ authorization: `Bearer ${t}` })
async function device(username: string, name = 'Phone') {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/native/login', remoteAddress: `10.7.0.${ip++}`, payload: { username, password: 'password123', device: { name, platform: 'android_phone' } } })
  return r.json().data as { accessToken: string; deviceSessionId: string }
}
const authorize = (tok: string, mediaItemId = itemId, quality?: string) =>
  app.inject({ method: 'POST', url: '/api/v1/downloads/authorize', headers: bearer(tok), payload: { mediaItemId, quality } })
const setPerm = (userId: string, body: Record<string, unknown>) =>
  app.inject({ method: 'PUT', url: `/api/v1/libraries/${libId}/permissions/${userId}`, headers: { cookie: adminCookie }, payload: body })

beforeAll(async () => {
  const h = await createTestApp('downloads'); app = h.app; db = h.db; dir = h.testDir; adminCookie = h.adminCookie; localNodeId = h.localNodeId
  const root = join(dir, 'lib'); mkdirSync(join(root, 'Clip (2020)'), { recursive: true })
  filePath = join(root, 'Clip (2020)', 'Clip (2020).mp4')
  content = Buffer.from(Array.from({ length: 50_000 }, (_, i) => (i * 31 + 7) % 251))
  writeFileSync(filePath, content)
  libId = await createLocalLibrary(db, localNodeId, 'Movies', root)
  const [lib] = await db.select().from(libraries).where(eq(libraries.id, libId))
  await scanLibrary(lib as unknown as Library, localNodeId, db)
  itemId = (await db.select().from(mediaItems).where(eq(mediaItems.library_id, libId)))[0].id
  alice = await createUser(db, app, 'alice'); bob = await createUser(db, app, 'bob'); carol = await createUser(db, app, 'carol')
  await grant(db, libId, alice.id, true, true)   // play only
  await grant(db, libId, bob.id, true, true)
  await grant(db, libId, carol.id, false, false) // cannot even see
  await setPerm(bob.id, { can_view: true, can_play: true, can_download: true })
}, 60000)
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })

describe('authorization', () => {
  it('downloads are for native devices only: a web session is refused', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/downloads/authorize', headers: { cookie: bob.cookie }, payload: { mediaItemId: itemId } })
    expect(r.statusCode).toBe(403); expect(r.json().code).toBe('native_device_required')
    expect((await app.inject({ method: 'POST', url: '/api/v1/downloads/authorize', payload: { mediaItemId: itemId } })).statusCode).toBe(401)
  })
  it('playback permission alone does not allow a download; an unseeable item looks missing', async () => {
    const a = await device('alice')
    const r = await authorize(a.accessToken); expect(r.statusCode).toBe(403); expect(r.json().code).toBe('download_not_permitted')
    const c = await device('carol')
    const hidden = await authorize(c.accessToken); expect(hidden.statusCode).toBe(404)
  })
  it('permission default is OFF and an omitted can_download keeps the current value', async () => {
    const perms = (await app.inject({ method: 'GET', url: `/api/v1/libraries/${libId}/permissions`, headers: { cookie: adminCookie } })).json().data
    expect(perms.find((p: { user_id: string }) => p.user_id === alice.id).can_download).toBe(false)
    expect((await setPerm(bob.id, { can_view: true, can_play: true })).json().data.can_download).toBe(true) // untouched
    expect((await setPerm(alice.id, { can_view: true, can_play: true })).json().data.can_download).toBe(false)
  })
  it('unavailable qualities and bad input are rejected; federated libraries are disabled', async () => {
    const b = await device('bob')
    expect((await authorize(b.accessToken, itemId, 'reduced')).statusCode).toBe(400)
    expect((await app.inject({ method: 'POST', url: '/api/v1/downloads/authorize', headers: bearer(b.accessToken), payload: { mediaItemId: 'x' } })).statusCode).toBe(400)
    const now = new Date().toISOString()
    await db.insert(nodes).values({ id: 'remote-1', name: 'Far Home', kind: 'remote', status: 'unknown', created_at: now, updated_at: now })
    await db.insert(libraries).values({ id: 'rlib-1', node_id: 'remote-1', name: 'Far', kind: 'movies', root_path: '/x', scan_status: 'idle', created_at: now, updated_at: now })
    const rid = crypto.randomUUID()
    await db.insert(mediaItems).values({ id: rid, library_id: 'rlib-1', kind: 'movie', title: 'R', sort_title: 'r', year: 2020, metadata_status: 'local', metadata_source: 'filename', created_at: now, updated_at: now })
    await db.insert(libraryPermissions).values({ id: crypto.randomUUID(), library_id: 'rlib-1', user_id: bob.id, can_view: true, can_play: true, can_download: true, created_at: now, updated_at: now })
    const r = await authorize(b.accessToken, rid); expect(r.statusCode).toBe(403); expect(r.json().code).toBe('federated_download_disabled')
  })
})

describe('lease lifecycle', () => {
  it('authorize -> full download verifies size + SHA-256 -> ranged resume -> list -> release', async () => {
    const b = await device('bob', 'Pixel')
    const r = await authorize(b.accessToken); expect(r.statusCode).toBe(200)
    const lease = r.json().data
    expect(lease.sizeBytes).toBe(content.length)
    expect(lease.sha256).toBe(createHash('sha256').update(content).digest('hex'))
    expect(lease.expiresAt - lease.issuedAt).toBe(LEASE_TTL_MS)
    expect(JSON.stringify(r.json())).not.toContain(dir) // no filesystem paths
    const full = await app.inject({ method: 'GET', url: lease.fileUrl, headers: bearer(b.accessToken) })
    expect(full.statusCode).toBe(200)
    expect(createHash('sha256').update(full.rawPayload).digest('hex')).toBe(lease.sha256)
    // interrupted transfer: first 12345 bytes, then resume
    const p1 = await app.inject({ method: 'GET', url: lease.fileUrl, headers: { ...bearer(b.accessToken), range: 'bytes=0-12344' } })
    const p2 = await app.inject({ method: 'GET', url: lease.fileUrl, headers: { ...bearer(b.accessToken), range: 'bytes=12345-' } })
    expect([p1.statusCode, p2.statusCode]).toEqual([206, 206])
    expect(createHash('sha256').update(Buffer.concat([p1.rawPayload, p2.rawPayload])).digest('hex')).toBe(lease.sha256)
    expect((await app.inject({ method: 'GET', url: lease.fileUrl, headers: { ...bearer(b.accessToken), range: 'bytes=999999-' } })).statusCode).toBe(416)
    const list = (await app.inject({ method: 'GET', url: '/api/v1/downloads', headers: bearer(b.accessToken) })).json().data
    expect(list.map((l: { leaseId: string }) => l.leaseId)).toContain(lease.leaseId)
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/downloads/${lease.leaseId}`, headers: bearer(b.accessToken) })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: lease.fileUrl, headers: bearer(b.accessToken) })).statusCode).toBe(403)
  })
  it('a lease is bound to its device and user: another device or household member cannot use it', async () => {
    const b1 = await device('bob', 'P1'); const b2 = await device('bob', 'P2'); const al = await device('alice')
    const lease = (await authorize(b1.accessToken)).json().data
    expect((await app.inject({ method: 'GET', url: lease.fileUrl, headers: bearer(b2.accessToken) })).statusCode).toBe(404)
    expect((await app.inject({ method: 'GET', url: lease.fileUrl, headers: bearer(al.accessToken) })).statusCode).toBe(404)
    expect((await app.inject({ method: 'GET', url: lease.fileUrl, headers: { cookie: bob.cookie } })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: `/api/v1/downloads/${lease.leaseId}/renew`, headers: bearer(b2.accessToken) })).statusCode).toBe(404)
  })
  it('device revocation ends new transfers and renewals; other devices keep theirs', async () => {
    const b1 = await device('bob', 'Lost'); const b2 = await device('bob', 'Kept')
    const l1 = (await authorize(b1.accessToken)).json().data; const l2 = (await authorize(b2.accessToken)).json().data
    await app.inject({ method: 'DELETE', url: `/api/v1/auth/devices/${b1.deviceSessionId}`, headers: bearer(b2.accessToken) })
    expect((await app.inject({ method: 'GET', url: l1.fileUrl, headers: bearer(b1.accessToken) })).statusCode).toBe(401)
    const [row] = await db.select().from(downloadLeases).where(eq(downloadLeases.id, l1.leaseId))
    expect(row.device_session_id).toBe(b1.deviceSessionId)
    expect((await app.inject({ method: 'GET', url: l2.fileUrl, headers: bearer(b2.accessToken) })).statusCode).toBe(200)
  })
  it('withdrawing download (or play) permission ends transfers and renewals; restoring re-allows', async () => {
    const b = await device('bob', 'Perm')
    const l = (await authorize(b.accessToken)).json().data
    await setPerm(bob.id, { can_view: true, can_play: true, can_download: false })
    const f = await app.inject({ method: 'GET', url: l.fileUrl, headers: bearer(b.accessToken) })
    expect(f.statusCode).toBe(403); expect(f.json().code).toBe('lease_revoked')
    expect((await app.inject({ method: 'POST', url: `/api/v1/downloads/${l.leaseId}/renew`, headers: bearer(b.accessToken) })).statusCode).toBe(403)
    expect((await authorize(b.accessToken)).statusCode).toBe(403)
    await setPerm(bob.id, { can_view: true, can_play: true, can_download: true })
    expect((await app.inject({ method: 'GET', url: l.fileUrl, headers: bearer(b.accessToken) })).statusCode).toBe(200)
  })
  it('expiry: transfers stop (410), a late reconnect can renew, the absolute ceiling cannot be exceeded', async () => {
    const b = await device('bob', 'Exp')
    const l = (await authorize(b.accessToken)).json().data
    await db.update(downloadLeases).set({ expires_at: Date.now() - 1000 }).where(eq(downloadLeases.id, l.leaseId))
    expect((await app.inject({ method: 'GET', url: l.fileUrl, headers: bearer(b.accessToken) })).statusCode).toBe(410)
    const ren = await app.inject({ method: 'POST', url: `/api/v1/downloads/${l.leaseId}/renew`, headers: bearer(b.accessToken) })
    expect(ren.statusCode).toBe(200); expect(ren.json().data.expiresAt).toBeGreaterThan(Date.now())
    expect((await app.inject({ method: 'GET', url: l.fileUrl, headers: bearer(b.accessToken) })).statusCode).toBe(200)
    await db.update(downloadLeases).set({ max_expires_at: Date.now() + 1000 }).where(eq(downloadLeases.id, l.leaseId))
    const capped = (await app.inject({ method: 'POST', url: `/api/v1/downloads/${l.leaseId}/renew`, headers: bearer(b.accessToken) })).json().data
    expect(capped.expiresAt).toBeLessThanOrEqual(Date.now() + 1000)
    await db.update(downloadLeases).set({ max_expires_at: Date.now() - 1 }).where(eq(downloadLeases.id, l.leaseId))
    expect((await app.inject({ method: 'POST', url: `/api/v1/downloads/${l.leaseId}/renew`, headers: bearer(b.accessToken) })).statusCode).toBe(410)
    expect(LEASE_MAX_MS).toBeGreaterThan(LEASE_TTL_MS)
  })
  it('re-authorising the same item supersedes the earlier lease; a replaced file must be re-authorised', async () => {
    const b = await device('bob', 'Re')
    const l1 = (await authorize(b.accessToken)).json().data; const l2 = (await authorize(b.accessToken)).json().data
    expect(l2.leaseId).not.toBe(l1.leaseId)
    expect((await app.inject({ method: 'GET', url: l1.fileUrl, headers: bearer(b.accessToken) })).statusCode).toBe(403)
    writeFileSync(filePath, Buffer.concat([content, Buffer.from('x')]))
    expect((await app.inject({ method: 'GET', url: l2.fileUrl, headers: bearer(b.accessToken) })).statusCode).toBe(404)
    writeFileSync(filePath, content)
  })
  it('transfer slots are bounded per device and for the Home', () => {
    const rel = [1, 2, 3].map(() => acquireTransferSlot('dev-x')!)
    expect(rel.every(Boolean)).toBe(true); expect(acquireTransferSlot('dev-x')).toBeNull()
    rel.forEach((r) => r()); const again = acquireTransferSlot('dev-x'); expect(again).not.toBeNull(); again!()
  })
  it('capabilities state the honest limits', async () => {
    const b = await device('bob', 'Cap')
    const c = (await app.inject({ method: 'GET', url: '/api/v1/downloads/capabilities', headers: bearer(b.accessToken) })).json().data
    expect(c.federatedDownloads).toBe(false); expect(c.notice).toMatch(/cannot learn about revocation/)
    expect(c.qualities.find((q: { id: string }) => q.id === 'original').available).toBe(true)
    expect(readFileSync(filePath).length).toBe(content.length)
  })
})
