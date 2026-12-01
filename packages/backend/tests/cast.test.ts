/** Wave V Phase 4: local-first Helix Cast — receiver authorization, handoff lifecycle, revocation, isolation. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { join } from 'path'
import { rmSync, writeFileSync, mkdirSync } from 'fs'
import { eq } from 'drizzle-orm'
import { libraries, mediaItems, castHandoffs } from '../src/db/schema'
import { scanLibrary } from '../src/services/scanner'
import { verifyStreamToken } from '../src/lib/signedTokens'
import { createTestApp, createUser, grant, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import type { Library } from '@helix/shared'

let app: TestApp, db: TestDb, dir: string, itemId: string, libId: string
let ip = 1
const bearer = (t: string) => ({ authorization: `Bearer ${t}` })
async function dev(username: string, name: string, platform: string) {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/native/login', remoteAddress: `10.6.0.${ip++}`, payload: { username, password: 'password123', device: { name, platform } } })
  return r.json().data as { accessToken: string; deviceSessionId: string }
}
const post = (tok: string, url: string, payload: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: `/api/v1/cast${url}`, headers: bearer(tok), payload })
const get = (tok: string, url: string) => app.inject({ method: 'GET', url: `/api/v1/cast${url}`, headers: bearer(tok) })
let alice: { id: string; cookie: string }, bob: { id: string; cookie: string }, carol: { id: string; cookie: string }
let phone: Awaited<ReturnType<typeof dev>>, tv: Awaited<ReturnType<typeof dev>>, bobTv: Awaited<ReturnType<typeof dev>>

beforeAll(async () => {
  const h = await createTestApp('cast'); app = h.app; db = h.db; dir = h.testDir
  const root = join(dir, 'lib'); mkdirSync(join(root, 'Clip (2020)'), { recursive: true })
  writeFileSync(join(root, 'Clip (2020)', 'Clip (2020).mp4'), Buffer.alloc(4096, 3))
  libId = await createLocalLibrary(db, h.localNodeId, 'Movies', root)
  const [lib] = await db.select().from(libraries).where(eq(libraries.id, libId))
  await scanLibrary(lib as unknown as Library, h.localNodeId, db)
  itemId = (await db.select().from(mediaItems).where(eq(mediaItems.library_id, libId)))[0].id
  alice = await createUser(db, app, 'alice'); bob = await createUser(db, app, 'bob'); carol = await createUser(db, app, 'carol')
  await grant(db, libId, alice.id); await grant(db, libId, bob.id); await grant(db, libId, carol.id, true, false)
  phone = await dev('alice', 'Alice phone', 'android_phone'); tv = await dev('alice', 'Living room TV', 'android_tv'); bobTv = await dev('bob', 'Bob TV', 'android_tv')
}, 60000)
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })

describe('receivers', () => {
  it('web sessions and non-TV devices cannot be receivers; discovery is empty until a TV opts in', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/v1/cast/receiver', headers: { cookie: alice.cookie }, payload: { enabled: true } })).statusCode).toBe(403)
    expect((await post(phone.accessToken, '/receiver', { enabled: true })).statusCode).toBe(403)
    expect((await get(phone.accessToken, '/receivers')).json().data).toEqual([])
    expect((await post(tv.accessToken, '/receiver', { enabled: true })).statusCode).toBe(200)
    await post(bobTv.accessToken, '/receiver', { enabled: true })
  })
  it('a member sees only their own opted-in, recently-seen TVs', async () => {
    await get(tv.accessToken, '/inbox')
    const list = (await get(phone.accessToken, '/receivers')).json().data
    expect(list.map((r: { name: string }) => r.name)).toEqual(['Living room TV'])
    expect(JSON.stringify(list)).not.toMatch(/token|hash|bob/i)
    await db.update((await import('../src/db/schema')).deviceSessions).set({ cast_seen_at: Date.now() - 60_000 }).where(eq((await import('../src/db/schema')).deviceSessions.id, tv.deviceSessionId))
    expect((await get(phone.accessToken, '/receivers')).json().data).toEqual([])
    await get(tv.accessToken, '/inbox')
  })
})

describe('handoff lifecycle', () => {
  it('handoff -> pickup -> accept -> play -> controls -> status -> return, all through the Home with each device\'s own session', async () => {
    const r = await post(phone.accessToken, '/handoffs', { receiverId: tv.deviceSessionId, mediaItemId: itemId, positionSeconds: 123.5, audioLanguage: 'de', subtitleLanguage: 'en' })
    expect(r.statusCode).toBe(200); const h = r.json().data; expect(h.state).toBe('pending')
    const inbox = (await get(tv.accessToken, '/inbox')).json().data
    expect(inbox.autoAccept).toBe(false); expect(inbox.handoffs).toHaveLength(1)
    expect(inbox.handoffs[0]).toMatchObject({ id: h.id, title: 'Clip', startSeconds: 123.5, audioLanguage: 'de', subtitleLanguage: 'en', controllerName: 'Alice phone' })
    expect(JSON.stringify(inbox)).not.toMatch(/token|hxa_|hxr_|password|stream\?/i) // media identity only: no credential, no URL
    // the receiver, not the controller, answers
    expect((await post(phone.accessToken, `/handoffs/${h.id}/respond`, { accept: true })).statusCode).toBe(404)
    expect((await post(tv.accessToken, `/handoffs/${h.id}/respond`, { accept: true })).json().data.state).toBe('accepted')
    expect((await post(tv.accessToken, `/handoffs/${h.id}/status`, { state: 'playing', positionSeconds: 130, durationSeconds: 5400 })).statusCode).toBe(200)
    expect((await get(phone.accessToken, `/handoffs/${h.id}`)).json().data).toMatchObject({ state: 'playing', positionSeconds: 130, durationSeconds: 5400 })
    // controls reach the receiver in its next status answer, in order
    await post(phone.accessToken, `/handoffs/${h.id}/command`, { type: 'pause' })
    const s1 = (await post(tv.accessToken, `/handoffs/${h.id}/status`, { state: 'playing', positionSeconds: 131 })).json().data
    expect(s1.command).toMatchObject({ seq: 1, type: 'pause' })
    await post(phone.accessToken, `/handoffs/${h.id}/command`, { type: 'seek', value: 900 })
    expect((await post(tv.accessToken, `/handoffs/${h.id}/status`, { state: 'paused', positionSeconds: 131 })).json().data.command).toMatchObject({ seq: 2, type: 'seek', value: 900 })
    expect((await post(phone.accessToken, `/handoffs/${h.id}/command`, { type: 'seek' })).statusCode).toBe(400)
    expect((await post(phone.accessToken, `/handoffs/${h.id}/command`, { type: 'format-disk' })).statusCode).toBe(400)
    // return playback to the phone at the confirmed place; the receiver is told to stop
    await post(tv.accessToken, `/handoffs/${h.id}/status`, { state: 'playing', positionSeconds: 905 })
    const back = (await post(phone.accessToken, `/handoffs/${h.id}/return`)).json().data
    expect(back).toEqual({ positionSeconds: 905, confirmed: true })
    expect((await post(tv.accessToken, `/handoffs/${h.id}/status`, { state: 'playing', positionSeconds: 906 })).statusCode).toBe(410)
    expect((await post(phone.accessToken, `/handoffs/${h.id}/command`, { type: 'play' })).statusCode).toBe(410)
  })
  it('declining ends it; an unanswered handoff expires; a newer handoff supersedes an older one', async () => {
    const a = (await post(phone.accessToken, '/handoffs', { receiverId: tv.deviceSessionId, mediaItemId: itemId, positionSeconds: 1 })).json().data
    expect((await post(tv.accessToken, `/handoffs/${a.id}/respond`, { accept: false })).json().data.state).toBe('declined')
    const b = (await post(phone.accessToken, '/handoffs', { receiverId: tv.deviceSessionId, mediaItemId: itemId, positionSeconds: 2 })).json().data
    await db.update(castHandoffs).set({ expires_at: Date.now() - 1 }).where(eq(castHandoffs.id, b.id))
    expect((await get(tv.accessToken, '/inbox')).json().data.handoffs).toEqual([])
    expect((await get(phone.accessToken, `/handoffs/${b.id}`)).json().data.state).toBe('expired')
    const c = (await post(phone.accessToken, '/handoffs', { receiverId: tv.deviceSessionId, mediaItemId: itemId, positionSeconds: 3 })).json().data
    const d = (await post(phone.accessToken, '/handoffs', { receiverId: tv.deviceSessionId, mediaItemId: itemId, positionSeconds: 4 })).json().data
    expect((await get(phone.accessToken, `/handoffs/${c.id}`)).json().data.state).toBe('cancelled')
    expect((await get(tv.accessToken, '/inbox')).json().data.handoffs.map((x: { id: string }) => x.id)).toEqual([d.id])
    await post(tv.accessToken, `/handoffs/${d.id}/respond`, { accept: false })
  })
  it('revoking either device ends the handoff at once', async () => {
    const tv2 = await dev('alice', 'Bedroom TV', 'android_tv'); await post(tv2.accessToken, '/receiver', { enabled: true })
    const h = (await post(phone.accessToken, '/handoffs', { receiverId: tv2.deviceSessionId, mediaItemId: itemId })).json().data
    await post(tv2.accessToken, `/handoffs/${h.id}/respond`, { accept: true })
    await app.inject({ method: 'DELETE', url: `/api/v1/auth/devices/${tv2.deviceSessionId}`, headers: bearer(phone.accessToken) })
    expect((await get(phone.accessToken, `/handoffs/${h.id}`)).json().data.state).toBe('cancelled')
    expect((await get(phone.accessToken, '/receivers')).json().data.map((r: { name: string }) => r.name)).not.toContain('Bedroom TV')
    const p2 = await dev('alice', 'Tablet', 'android_tablet')
    const h2 = (await post(p2.accessToken, '/handoffs', { receiverId: tv.deviceSessionId, mediaItemId: itemId })).json().data
    await post(tv.accessToken, `/handoffs/${h2.id}/respond`, { accept: true })
    await app.inject({ method: 'POST', url: '/api/v1/auth/native/logout', headers: bearer(p2.accessToken) })
    expect((await post(tv.accessToken, `/handoffs/${h2.id}/status`, { state: 'playing', positionSeconds: 5 })).statusCode).toBe(410)
  })
})

describe('authorization and isolation', () => {
  it('another member\'s TV, a non-receiver and unknown devices are all "not found"', async () => {
    expect((await post(phone.accessToken, '/handoffs', { receiverId: bobTv.deviceSessionId, mediaItemId: itemId })).statusCode).toBe(404)
    const quiet = await dev('alice', 'Quiet TV', 'android_tv')
    expect((await post(phone.accessToken, '/handoffs', { receiverId: quiet.deviceSessionId, mediaItemId: itemId })).statusCode).toBe(404)
    expect((await post(phone.accessToken, '/handoffs', { receiverId: crypto.randomUUID(), mediaItemId: itemId })).statusCode).toBe(404)
    expect((await post(phone.accessToken, '/handoffs', { receiverId: phone.deviceSessionId, mediaItemId: itemId })).statusCode).toBe(404)
  })
  it('only titles the controller may play can be handed off; others cannot read or steer a handoff', async () => {
    const cph = await dev('carol', 'Carol phone', 'android_phone'); const ctv = await dev('carol', 'Carol TV', 'android_tv'); await post(ctv.accessToken, '/receiver', { enabled: true })
    expect((await post(cph.accessToken, '/handoffs', { receiverId: ctv.deviceSessionId, mediaItemId: itemId })).statusCode).toBe(404)
    const h = (await post(phone.accessToken, '/handoffs', { receiverId: tv.deviceSessionId, mediaItemId: itemId })).json().data
    expect((await get(bobTv.accessToken, `/handoffs/${h.id}`)).statusCode).toBe(404)
    expect((await post(cph.accessToken, `/handoffs/${h.id}/command`, { type: 'stop' })).statusCode).toBe(404)
    expect((await app.inject({ method: 'GET', url: `/api/v1/cast/handoffs/${h.id}`, headers: { cookie: alice.cookie } })).statusCode).toBe(403)
    await post(tv.accessToken, `/handoffs/${h.id}/respond`, { accept: false })
  })
})

describe('external receiver grant (foundation)', () => {
  it('is short-lived, file-scoped, session-bound, identity-free, and dies with the issuing device', async () => {
    const p = await dev('alice', 'Cast phone', 'android_phone')
    const r = await post(p.accessToken, '/external-grant', { mediaItemId: itemId }); expect(r.statusCode).toBe(200)
    const g = r.json().data; const token = new URL(g.url, 'http://x').searchParams.get('token')!
    const v = verifyStreamToken(token)!; const payload = JSON.parse(Buffer.from(token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString())
    expect(payload.exp - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(600)
    expect(v.binding).toEqual({ kind: 'd', id: p.deviceSessionId })
    expect(JSON.stringify(g)).not.toMatch(/hxa_|hxr_|federation|viewer/i)
    expect((await app.inject({ method: 'GET', url: g.url })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: g.url, headers: { range: 'bytes=0-9' } })).statusCode).toBe(206)
    await app.inject({ method: 'POST', url: '/api/v1/auth/native/logout', headers: bearer(p.accessToken) })
    expect((await app.inject({ method: 'GET', url: g.url })).statusCode).toBe(401)
    const cph = await dev('carol', 'Carol phone 2', 'android_phone')
    expect((await post(cph.accessToken, '/external-grant', { mediaItemId: itemId })).statusCode).toBe(404)
  })
})

describe('Helix Connect (Wave VI): receiver details, adapters, interruption recovery', () => {
  it('describes only the member\'s own TV with availability, capabilities and confirmation mode; stale TVs show as unavailable on request', async () => {
    await post(tv.accessToken, '/receiver', { enabled: true }); await get(tv.accessToken, '/inbox')
    const list = (await get(phone.accessToken, '/receivers?details=1')).json().data
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ kind: 'helix_tv', deviceType: 'television', available: true, confirmation: 'on_screen', activePlayback: null })
    expect(list[0].capabilities).toEqual(['play', 'pause', 'seek', 'stop', 'return'])
    expect(JSON.stringify(list)).not.toMatch(/token|hash|bob/i)
    const { deviceSessions } = await import('../src/db/schema')
    await db.update(deviceSessions).set({ cast_seen_at: Date.now() - 60_000 }).where(eq(deviceSessions.id, tv.deviceSessionId))
    expect((await get(phone.accessToken, '/receivers?details=1')).json().data).toEqual([])
    const all = (await get(phone.accessToken, '/receivers?includeUnavailable=1')).json().data
    expect(all).toHaveLength(1); expect(all[0].available).toBe(false)
    await get(tv.accessToken, '/inbox')
  })
  it('adapters are reported honestly: Google Cast needs an owner-registered App ID and is unqualified, DLNA is deferred', async () => {
    const a = (await get(phone.accessToken, '/adapters')).json().data as Array<{ kind: string; state: string; implemented: boolean; qualifiedOnHardware: boolean; blocker: string | null }>
    expect(a.map((x) => x.kind)).toEqual(['helix_tv', 'google_cast', 'dlna'])
    expect(a.every((x) => x.qualifiedOnHardware === false)).toBe(true)
    expect(a.find((x) => x.kind === 'google_cast')).toMatchObject({ state: 'not_configured', implemented: false, blocker: 'cast_app_id_not_configured' })
    expect(a.find((x) => x.kind === 'dlna')).toMatchObject({ state: 'deferred', implemented: false })
    const { adapterStatuses, castAppIdFromEnv } = await import('../src/services/cast')
    expect(castAppIdFromEnv({ HELIX_CAST_APP_ID: 'not-an-id' } as NodeJS.ProcessEnv)).toBeNull() // never accepts or invents an id
    expect(adapterStatuses({ HELIX_CAST_APP_ID: 'ab12cd34' } as NodeJS.ProcessEnv).find((x) => x.kind === 'google_cast')).toMatchObject({ state: 'available', implemented: false, blocker: 'cast_sender_not_implemented' })
  })
  it('an external grant for an unconfigured or deferred receiver family is refused; a plain grant still works', async () => {
    const mid = (await db.select().from((await import('../src/db/schema')).mediaItems))[0].id
    for (const kind of ['google_cast', 'dlna', 'helix_tv', 'airplay']) {
      const r = await post(phone.accessToken, '/external-grant', { mediaItemId: mid, receiverKind: kind })
      expect(r.statusCode, kind).toBe(409); expect(r.json().code).toBe('receiver_not_configured')
    }
    expect((await post(phone.accessToken, '/external-grant', { mediaItemId: mid })).statusCode).toBe(200)
  })
})
