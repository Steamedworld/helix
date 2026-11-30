/**
 * Source-controlled sharing — REAL HTTP, three independent Helix instances.
 *
 *   S  source Home ("Cabin")        Films (Solaris, Stalker) + Private (Hidden Gem)
 *   A  Trusted Home granted Films   (view, then play)
 *   B  Trusted Home with no grants  (empty access policy)
 *
 * Both A and B are paired ONLY through invitations. SIMULATED multi-instance rehearsal on one
 * machine — not physical deployment qualification.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { join } from 'path'
import { readFileSync } from 'fs'
import { eq } from 'drizzle-orm'
import { createLocalLibrary } from './helpers/fixtures'
import { startHome, disposeHome, synth, scanHome, inject, http, type Home } from './helpers/twoHomes'
import { libraries, nodes, mediaItems, mediaFiles, trustedHomeAuditEvents, peerLibraryGrants } from '../src/db/schema'
import { decryptApiKey } from '../src/services/integrations/encryption'

let S: Home, A: Home, B: Home
let sFilms: string, sPrivate: string
let aSrc: string, bSrc: string // S as known to A and to B
let credA: string, credB: string
let solarisId: string, stalkerId: string, hiddenId: string
let manualToken: string
const bearer = (c: string) => ({ Authorization: `Bearer ${c}` })
const admin = (h: Home, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  inject(h, method, url, { cookie: h.adminCookie, payload })
const titlesOn = async (h: Home) => (await h.db.select({ t: mediaItems.title }).from(mediaItems)).map((r) => r.t).sort()
const solarisPath = () => join(S.testDir, 'films', 'Solaris (1972)', 'Solaris (1972).mp4')

async function pair(viewer: Home, label: string): Promise<{ sourceNodeId: string; credential: string }> {
  const inv = await admin(S, 'POST', '/api/v1/trusted-home-invites', { label })
  const res = await admin(viewer, 'POST', '/api/v1/trusted-homes/accept-invite', { invite: inv.json().data.compact, syncNow: true })
  expect(res.statusCode, res.body).toBe(200)
  const sourceNodeId = res.json().data.node_id as string
  const [node] = await viewer.db.select().from(nodes).where(eq(nodes.id, sourceNodeId))
  return { sourceNodeId, credential: decryptApiKey(node.api_token_encrypted!, viewer.testDir) }
}
const share = (peer: Home, libraryId: string, canPlay: boolean) =>
  admin(S, 'PUT', `/api/v1/nodes/${peer.localNodeId}/sharing/libraries/${libraryId}`, { canPlay })
const unshare = (peer: Home, libraryId: string) =>
  admin(S, 'DELETE', `/api/v1/nodes/${peer.localNodeId}/sharing/libraries/${libraryId}`)
const sync = (viewer: Home, sourceNodeId: string) => admin(viewer, 'POST', `/api/v1/nodes/${sourceNodeId}/sync`)

beforeAll(async () => {
  S = await startHome('shareS', 'Cabin')
  A = await startHome('shareA', 'House A')
  B = await startHome('shareB', 'House B')
  synth(solarisPath(), 3)
  synth(join(S.testDir, 'films', 'Stalker (1979)', 'Stalker (1979).mp4'), 5)
  synth(join(S.testDir, 'private', 'Hidden Gem (2001)', 'Hidden Gem (2001).mp4'), 4)
  sFilms = await createLocalLibrary(S.db, S.localNodeId, 'Films', join(S.testDir, 'films'))
  sPrivate = await createLocalLibrary(S.db, S.localNodeId, 'Private Vault', join(S.testDir, 'private'))
  await scanHome(S, sFilms)
  await scanHome(S, sPrivate)
  const id = async (t: string) => (await S.db.select({ id: mediaItems.id }).from(mediaItems).where(eq(mediaItems.title, t)))[0].id
  solarisId = await id('Solaris'); stalkerId = await id('Stalker'); hiddenId = await id('Hidden Gem')
  const pa = await pair(A, 'House A'); aSrc = pa.sourceNodeId; credA = pa.credential
  const pb = await pair(B, 'House B'); bSrc = pb.sourceNodeId; credB = pb.credential
}, 90_000)

afterAll(async () => {
  await Promise.all([disposeHome(S), disposeHome(A), disposeHome(B)])
})

describe('Pairing does not imply catalog access', () => {
  it('a freshly paired Home holds no libraries or items and has no grants', async () => {
    expect(await titlesOn(A)).toEqual([])
    expect(await titlesOn(B)).toEqual([])
    expect(await A.db.select().from(libraries).where(eq(libraries.node_id, aSrc))).toHaveLength(0)
    expect(await S.db.select().from(peerLibraryGrants)).toHaveLength(0)
  })

  it('health and capabilities still negotiate, without exposing private catalog information', async () => {
    for (const path of ['/api/v1/federation/health', '/api/v1/federation/capabilities']) {
      const r = await http(S, 'GET', path, bearer(credA))
      expect(r.status).toBe(200)
      expect(r.text).not.toMatch(/Solaris|Stalker|Hidden Gem|Private Vault|Films/)
    }
  })

  it('every federation data surface answers as if the media did not exist', async () => {
    const cat = await http(S, 'GET', '/api/v1/federation/catalog', bearer(credA))
    expect(cat.json.data.libraries).toEqual([])
    expect(cat.json.data.items).toEqual([])
    expect(cat.json.data.scope).toEqual({ mode: 'scoped', libraryIds: [] })
    expect(cat.text).not.toMatch(/Solaris|Stalker|Hidden Gem|Private Vault|Films/)
    expect(cat.text).not.toContain(solarisId)

    const missing = await http(S, 'GET', '/api/v1/federation/media/00000000-0000-0000-0000-000000000000/artwork/poster', bearer(credA))
    const art = await http(S, 'GET', `/api/v1/federation/media/${solarisId}/artwork/poster`, bearer(credA))
    expect(art.status).toBe(404)
    expect(art.json).toEqual(missing.json) // indistinguishable from a nonexistent item

    const intentUnknown = await http(S, 'POST', '/api/v1/federation/playback-intent', bearer(credA), { mediaItemId: '00000000-0000-0000-0000-000000000000' })
    const intent = await http(S, 'POST', '/api/v1/federation/playback-intent', bearer(credA), { mediaItemId: solarisId })
    expect(intent.json.data).toEqual({ status: 'unavailable', reason: 'file_missing' })
    expect(intent.json).toEqual(intentUnknown.json)

    const stream = await http(S, 'GET', `/api/v1/federation/media/${solarisId}/stream`, bearer(credA))
    expect(stream.status).toBe(404)
    const fileId = (await S.db.select({ id: mediaFiles.id }).from(mediaFiles).where(eq(mediaFiles.media_item_id, solarisId)))[0].id
    const byFile = await http(S, 'POST', '/api/v1/federation/playback-intent', bearer(credA), { mediaFileId: fileId })
    expect(byFile.json.data).toEqual({ status: 'unavailable', reason: 'file_missing' })

    // Progress exchange is enabled on both sides, so only the sharing policy can deny it.
    await S.db.update(nodes).set({ allow_progress_receive: 1 }).where(eq(nodes.id, S.localNodeId))
    for (const h of [A, B]) await S.db.update(nodes).set({ progress_sync_enabled: 1, allow_progress_push: 1, allow_progress_receive: 1 }).where(eq(nodes.id, h.localNodeId))
    const prog = await http(S, 'GET', `/api/v1/federation/media/${solarisId}/remote-progress`, { ...bearer(credA), 'x-caller-node-id': A.localNodeId })
    expect(prog.status).toBe(404)
    const put = await http(S, 'PUT', `/api/v1/federation/media/${solarisId}/watch-progress`, bearer(credA), { positionSeconds: 5, durationSeconds: 100, watched: false, updatedAt: new Date().toISOString() })
    expect(put.status).toBe(404)
  })

  it('the viewer-side sync imports nothing', async () => {
    const r = await sync(A, aSrc)
    expect(r.statusCode, r.body).toBe(200)
    expect(await titlesOn(A)).toEqual([])
  })
})

describe('Explicit grants', () => {
  it('granting view-only shares metadata for that library alone', async () => {
    expect((await share(A, sFilms, false)).statusCode).toBe(200)
    const r = await sync(A, aSrc)
    expect(r.statusCode, r.body).toBe(200)
    expect(await titlesOn(A)).toEqual(['Solaris', 'Stalker'])
    const libs = await A.db.select().from(libraries).where(eq(libraries.node_id, aSrc))
    expect(libs.map((l) => l.name)).toEqual(['Films'])
    // Policy for B is untouched.
    await sync(B, bSrc)
    expect(await titlesOn(B)).toEqual([])
  })

  it('view-only does not authorise playback, streaming or progress', async () => {
    const intent = await http(S, 'POST', '/api/v1/federation/playback-intent', bearer(credA), { mediaItemId: solarisId })
    expect(intent.json.data).toEqual({ status: 'unavailable', reason: 'file_missing' })
    expect((await http(S, 'GET', `/api/v1/federation/media/${solarisId}/stream`, bearer(credA))).status).toBe(404)
    // …but artwork (metadata) is allowed to be requested (404 here only because the fixture has no artwork).
    const art = await http(S, 'GET', `/api/v1/federation/media/${solarisId}/artwork/poster`, bearer(credA))
    expect(art.json.error).toMatch(/No poster/)
    expect((await http(S, 'GET', `/api/v1/federation/media/${hiddenId}/artwork/poster`, bearer(credA))).json.error).toBe('Media item not found')
  })

  it('granting play enables stream delivery, byte-exact and ranged', async () => {
    expect((await share(A, sFilms, true)).statusCode).toBe(200)
    const intent = await http(S, 'POST', '/api/v1/federation/playback-intent', bearer(credA), { mediaItemId: solarisId })
    expect(intent.json.data.status).toBe('ready')
    const res = await fetch(`${S.url}/api/v1/federation/media/${solarisId}/stream`, { headers: { ...bearer(credA), range: 'bytes=100-1123' } })
    expect(res.status).toBe(206)
    expect(Buffer.compare(Buffer.from(await res.arrayBuffer()), readFileSync(solarisPath()).subarray(100, 1124))).toBe(0)
    // The private library is still not playable.
    expect((await http(S, 'GET', `/api/v1/federation/media/${hiddenId}/stream`, bearer(credA))).status).toBe(404)
  })

  it('progress exchange follows the play grant', async () => {
    const hdr = { ...bearer(credA), 'x-caller-node-id': A.localNodeId }
    const put = await http(S, 'PUT', `/api/v1/federation/media/${solarisId}/watch-progress`, hdr, { positionSeconds: 30, durationSeconds: 100, watched: false, updatedAt: new Date().toISOString() })
    expect(put.status, put.text).toBeLessThan(300)
    const get = await http(S, 'GET', `/api/v1/federation/media/${solarisId}/remote-progress`, hdr)
    expect(get.json.data.remoteProgress).toMatchObject({ available: true, positionSeconds: 30 })
    const denied = await http(S, 'PUT', `/api/v1/federation/media/${hiddenId}/watch-progress`, hdr, { positionSeconds: 30, durationSeconds: 100, watched: false, updatedAt: new Date().toISOString() })
    expect(denied.status).toBe(404)
  })

  it('a peer cannot reach another library by guessing identifiers', async () => {
    const cat = await http(S, 'GET', '/api/v1/federation/catalog', bearer(credA))
    expect(cat.text).not.toMatch(/Hidden Gem|Private Vault/)
    expect(cat.text).not.toContain(hiddenId)
    expect(cat.text).not.toContain(sPrivate)
    expect(cat.json.data.scope.libraryIds).toEqual([sFilms])
  })

  it('B (empty policy) cannot use A\'s grant, A\'s identity, or A\'s identifiers', async () => {
    expect((await http(S, 'GET', '/api/v1/federation/media/' + solarisId + '/stream', bearer(credB))).status).toBe(404)
    // Impersonating A with B's credential is refused outright.
    const spoof = await http(S, 'GET', `/api/v1/federation/media/${solarisId}/remote-progress`, { ...bearer(credB), 'x-caller-node-id': A.localNodeId })
    expect(spoof.status).toBe(403)
    // A's credential presented with B's identity header is also refused.
    expect((await http(S, 'GET', '/api/v1/federation/health', { ...bearer(credA), 'x-caller-node-id': B.localNodeId })).status).toBe(403)
    // Granting A did not mutate B's view.
    expect((await http(S, 'GET', '/api/v1/federation/catalog', bearer(credB))).json.data.items).toEqual([])
  })

  it('only administrators can administer sharing', async () => {
    const r = await inject(S, 'PUT', `/api/v1/nodes/${A.localNodeId}/sharing/libraries/${sFilms}`, { payload: { canPlay: true } })
    expect(r.statusCode).toBe(401)
    const info = await admin(S, 'GET', `/api/v1/nodes/${A.localNodeId}/sharing`)
    const d = info.json().data
    expect(d.mode).toBe('scoped')
    expect(d.libraries.find((l: { id: string }) => l.id === sFilms)).toMatchObject({ shared: true, canView: true, canPlay: true })
    expect(d.libraries.find((l: { id: string }) => l.id === sPrivate)).toMatchObject({ shared: false, canView: false, canPlay: false })
    expect(d.recentActivity.map((e: { action: string }) => e.action)).toContain('sharing_grant_added')
    expect(JSON.stringify(d)).not.toMatch(/token|credential|hash/i)
  })

  it('unknown library or peer ids are refused', async () => {
    expect((await share(A, '00000000-0000-0000-0000-000000000000', true)).statusCode).toBe(404)
    const r = await admin(S, 'PUT', '/api/v1/nodes/not-a-peer/sharing/libraries/' + sFilms, { canPlay: true })
    expect(r.statusCode).toBe(404)
  })
})

describe('Revocation', () => {
  let streamUrl: string

  it('new requests are denied immediately, including with an already-issued signed URL', async () => {
    const intent = await http(S, 'POST', '/api/v1/federation/playback-intent', bearer(credA), { mediaItemId: solarisId })
    streamUrl = intent.json.data.streamUrl as string
    expect((await fetch(streamUrl, { headers: { range: 'bytes=0-9' } })).status).toBe(206)

    expect((await unshare(A, sFilms)).json().data.removed).toBe(true)
    expect((await fetch(streamUrl, { headers: { range: 'bytes=0-9' } })).status).toBe(404)
    expect((await http(S, 'GET', `/api/v1/federation/media/${solarisId}/stream`, bearer(credA))).status).toBe(404)
    expect((await http(S, 'POST', '/api/v1/federation/playback-intent', bearer(credA), { mediaItemId: solarisId })).json.data.status).toBe('unavailable')
    expect((await http(S, 'GET', '/api/v1/federation/catalog', bearer(credA))).json.data.items).toEqual([])
  })

  it('synchronisation removes previously imported entries, search results and alternatives', async () => {
    expect(await titlesOn(A)).toEqual(['Solaris', 'Stalker']) // still imported until A next syncs
    const r = await sync(A, aSrc)
    expect(r.statusCode, r.body).toBe(200)
    expect(await titlesOn(A)).toEqual([])
    expect(await A.db.select().from(libraries).where(eq(libraries.node_id, aSrc))).toHaveLength(0)
    expect(await A.db.select().from(mediaFiles).where(eq(mediaFiles.node_id, aSrc))).toHaveLength(0)
    const search = await admin(A, 'GET', '/api/v1/search?q=solaris')
    expect(search.json().data.items).toHaveLength(0)
    // Stale catalog knowledge cannot obtain playback: the source refuses new authorisation.
    expect((await http(S, 'POST', '/api/v1/federation/playback-intent', bearer(credA), { mediaItemId: solarisId })).json.data.status).toBe('unavailable')
    // The source's own media is untouched.
    expect(await titlesOn(S)).toEqual(['Hidden Gem', 'Solaris', 'Stalker'])
    expect(readFileSync(solarisPath()).length).toBeGreaterThan(0)
  })

  it('a re-grant restores the catalog in full, even through an incremental sync', async () => {
    await share(A, sFilms, true)
    const r = await sync(A, aSrc)
    expect(r.statusCode, r.body).toBe(200)
    expect(await titlesOn(A)).toEqual(['Solaris', 'Stalker'])
  })

  it('removal is audited without exposing credentials', async () => {
    await new Promise((r) => setTimeout(r, 100))
    const rows = await S.db.select().from(trustedHomeAuditEvents)
    const actions = rows.map((r) => r.action)
    expect(actions).toEqual(expect.arrayContaining(['sharing_grant_added', 'sharing_grant_changed', 'sharing_grant_removed', 'sharing_access_denied']))
    const blob = JSON.stringify(rows)
    expect(blob).not.toContain(credA)
    expect(blob).not.toContain(credB)
  })

  it('relationship revocation removes its grants and stops every surface', async () => {
    expect((await admin(S, 'POST', `/api/v1/nodes/${A.localNodeId}/revoke-relationship`)).statusCode).toBe(200)
    expect(await S.db.select().from(peerLibraryGrants).where(eq(peerLibraryGrants.node_id, A.localNodeId))).toHaveLength(0)
    expect((await http(S, 'GET', '/api/v1/federation/catalog', bearer(credA))).status).toBe(401)
    expect((await share(A, sFilms, true)).statusCode).toBe(409) // cannot grant to a revoked relationship
  })
})

describe('Legacy Home-wide token pairing', () => {
  it('stays unscoped and working (documented), but cannot be scoped per Home', async () => {
    manualToken = (await admin(S, 'POST', '/api/v1/federation/token')).json().data.token
    const cat = await http(S, 'GET', '/api/v1/federation/catalog', bearer(manualToken))
    expect(cat.json.data.items.length).toBe(3)
    expect(cat.json.data.scope).toBeUndefined()
    // A legacy-paired Home appears with mode "legacy" and refuses scoped grants.
    const id = 'legacy-peer-0000000000000001'
    await S.db.insert(nodes).values({ id, name: 'Old Friend', kind: 'remote', status: 'unknown', created_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    expect((await admin(S, 'GET', `/api/v1/nodes/${id}/sharing`)).json().data.mode).toBe('legacy')
    expect((await share({ localNodeId: id } as Home, sFilms, true)).statusCode).toBe(409)
  })

  it('a scoped relationship credential is never promoted by the legacy token existing', async () => {
    // B still has no grants even though the Home-wide token now exists.
    expect((await http(S, 'GET', '/api/v1/federation/catalog', bearer(credB))).json.data.items).toEqual([])
    expect((await http(S, 'GET', `/api/v1/federation/media/${solarisId}/stream`, bearer(credB))).status).toBe(404)
  })
})

describe('Local media functionality is unchanged', () => {
  it('the source\'s own members and admin still see and play everything locally', async () => {
    const list = await admin(S, 'GET', '/api/v1/search?q=hidden')
    expect(list.json().data.items).toHaveLength(1)
    const fileId = (await S.db.select({ id: mediaFiles.id }).from(mediaFiles).where(eq(mediaFiles.media_item_id, hiddenId)))[0].id
    const s = await inject(S, 'GET', `/api/v1/media-files/${fileId}/stream`, { cookie: S.adminCookie, headers: { range: 'bytes=0-9' } })
    expect(s.statusCode).toBe(206)
  })
})
