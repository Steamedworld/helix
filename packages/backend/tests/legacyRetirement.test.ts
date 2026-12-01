/**
 * Wave VI Phase 4: legacy (Home-wide token) credential retirement against real HTTP instances.
 * Two independent Homes on 127.0.0.1: the source (holds the Home-wide token) and a viewer paired through a scoped invite.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { join } from 'path'
import { eq } from 'drizzle-orm'
import { libraries, nodes, legacyRetirements } from '../src/db/schema'
import { createUser, createLocalLibrary } from './helpers/fixtures'
import { startHome, disposeHome, scanHome, synth, type Home } from './helpers/twoHomes'

let S: Home, P: Home, oldToken = '', scopedNode = ''
const adminS = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => S.app.inject({ method, url, headers: { cookie: S.adminCookie }, payload })
const adminP = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => P.app.inject({ method, url, headers: { cookie: P.adminCookie }, payload })
const report = async () => (await adminS('GET', '/api/v1/nodes/legacy-migration')).json().data
const overHttp = (token: string) => fetch(`${S.url}/api/v1/federation/health`, { headers: { authorization: `Bearer ${token}` } })
const now = () => new Date().toISOString()

beforeAll(async () => {
  S = await startHome('legS', 'Source House'); P = await startHome('legP', 'Main House')
  synth(join(S.testDir, 'films', 'Solaris (1972)', 'Solaris (1972).mp4'), 3)
  const lib = await createLocalLibrary(S.db, S.localNodeId, 'Films', join(S.testDir, 'films')); await scanHome(S, lib)
  oldToken = (await adminS('POST', '/api/v1/federation/token')).json().data.token
  // A legacy peer: paired by the Home-wide token, named like the viewer Home that will get a scoped replacement.
  await S.db.insert(nodes).values({ id: 'legacy-main', name: 'Main House', kind: 'remote', status: 'unknown', federation_token_hash: 'x'.repeat(64), created_at: now(), updated_at: now() })
}, 120_000)
afterAll(async () => { await Promise.all([S, P].map((h) => disposeHome(h))) })

describe('legacy credential retirement (real HTTP)', () => {
  it('the Home-wide token works over HTTP and the report explains its effective scope without exposing secrets', async () => {
    expect((await overHttp(oldToken)).status).toBe(200)
    const r = await report()
    expect(r.state).toBe('in_progress'); expect(r.tokenActive).toBe(true); expect(r.canRetireNow).toBe(false)
    expect(r.peers[0]).toMatchObject({ name: 'Main House', status: 'needs_repairing' }); expect(r.peers[0].effectiveAccess).toMatch(/every library/i)
    expect(JSON.stringify(r)).not.toContain(oldToken)
  })

  it('retirement is explicit: no confirmation is refused, an unreplaced peer must be acknowledged, and nothing changes meanwhile', async () => {
    expect((await adminS('POST', '/api/v1/nodes/legacy-migration/retire', {})).statusCode).toBe(400)
    const refused = await adminS('POST', '/api/v1/nodes/legacy-migration/retire', { confirm: true })
    expect(refused.statusCode).toBe(409); expect(refused.json().code).toBe('unmigrated_peers'); expect(refused.json().unmigrated[0].nodeId).toBe('legacy-main')
    expect((await overHttp(oldToken)).status).toBe(200) // not silently invalidated
    const user = await createUser(S.db, S.app, 'viewer')
    expect((await S.app.inject({ method: 'POST', url: '/api/v1/nodes/legacy-migration/retire', headers: { cookie: user.cookie }, payload: { confirm: true } })).statusCode).toBe(403)
  })

  it('a verified scoped replacement with only the chosen library lets retirement proceed, then the old token is proven dead', async () => {
    // Replacement relationship: scoped invite, one library shared on purpose, first real use confirms it.
    const inv = await adminS('POST', '/api/v1/trusted-home-invites', { label: 'Main House' })
    const acc = await adminP('POST', '/api/v1/trusted-homes/accept-invite', { invite: inv.json().data.compact, syncNow: false })
    expect(acc.statusCode, acc.body).toBe(200); scopedNode = acc.json().data.node_id
    const [lib] = await S.db.select().from(libraries).where(eq(libraries.node_id, S.localNodeId))
    await adminS('PUT', `/api/v1/nodes/${P.localNodeId}/sharing/libraries/${lib.id}`, { canPlay: true })
    expect((await adminP('POST', `/api/v1/nodes/${scopedNode}/sync`)).statusCode).toBe(200)
    let r = await report()
    expect(r.peers[0].status).toBe('replacement_verified'); expect(r.state).toBe('ready_to_retire'); expect(r.canRetireNow).toBe(true)

    expect((await adminS('POST', '/api/v1/nodes/legacy-migration/verify-retired', { token: oldToken })).json().code).toBe('not_retired')
    const done = await adminS('POST', '/api/v1/nodes/legacy-migration/retire', { confirm: true })
    expect(done.statusCode, done.body).toBe(200); expect(done.json().data).toMatchObject({ retired: true, disconnectedPeers: 0, state: 'retired_unverified' })
    r = await report(); expect(r.state).toBe('retired_unverified') // a retirement alone is not "complete"

    expect((await overHttp(oldToken)).status).toBe(401) // the retired credential no longer authenticates over real HTTP
    expect((await adminP('POST', `/api/v1/nodes/${scopedNode}/sync`)).statusCode).toBe(200) // legitimate scoped access is preserved
    const bad = await adminS('POST', '/api/v1/nodes/legacy-migration/verify-retired', { token: 'short' }); expect(bad.statusCode).toBe(400)
    const ok = await adminS('POST', '/api/v1/nodes/legacy-migration/verify-retired', { token: oldToken })
    expect(ok.statusCode).toBe(200); expect(ok.json().data).toMatchObject({ verified: true, state: 'complete' })
    r = await report(); expect(r.state).toBe('complete'); expect(r.verifiedAt).not.toBeNull()
  })

  it('a later token and an unreplaced peer can only be retired by naming that peer; the retirement record holds no secrets', async () => {
    const t2 = (await adminS('POST', '/api/v1/federation/token')).json().data.token
    await S.db.insert(nodes).values({ id: 'legacy-orphan', name: 'Orphan Home', kind: 'remote', status: 'unknown', federation_token_hash: 'y'.repeat(64), created_at: now(), updated_at: now() })
    expect((await report()).state).toBe('in_progress')
    expect((await adminS('POST', '/api/v1/nodes/legacy-migration/verify-retired', { token: t2 })).json().code).toBe('not_retired')
    const wrong = await adminS('POST', '/api/v1/nodes/legacy-migration/retire', { confirm: true, acknowledgeUnmigrated: ['something-else'] }); expect(wrong.statusCode).toBe(409)
    const ok = await adminS('POST', '/api/v1/nodes/legacy-migration/retire', { confirm: true, acknowledgeUnmigrated: ['legacy-orphan', 'legacy-main'] })
    expect(ok.statusCode).toBe(200); expect(ok.json().data.disconnectedPeers).toBeGreaterThanOrEqual(1)
    expect((await overHttp(t2)).status).toBe(401)
    const rows = JSON.stringify(await S.db.select().from(legacyRetirements))
    expect(rows).not.toContain(t2); expect(rows).not.toContain(oldToken); expect(JSON.stringify(await report())).not.toContain(t2)
    expect((await S.db.select().from(legacyRetirements)).length).toBe(2)
  })
})
