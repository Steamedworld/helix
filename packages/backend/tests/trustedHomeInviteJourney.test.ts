/**
 * Trusted Home invitation journey — REAL HTTP, two independent Helix instances.
 *
 * Two servers listen on 127.0.0.1 random ports with separate databases, data folders and
 * encryption keys. They are paired ONLY through the invitation flow (no manual token), and
 * every request between them is actual HTTP. This is the qualification the original
 * defect escaped (the old tests mocked fetch).
 *
 * SIMULATED multi-instance rehearsal on one machine — not physical deployment qualification.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { join } from 'path'
import { readFileSync } from 'fs'
import { eq } from 'drizzle-orm'
import { createUser, grant, createLocalLibrary } from './helpers/fixtures'
import { startHome, stopHome, restartHome, disposeHome, synth, scanHome, inject, http, type Home } from './helpers/twoHomes'
import { libraries, nodes, mediaItems, federatedProgressOutbox, remoteWatchProgress, trustedHomeAuditEvents, trustedHomeInvites } from '../src/db/schema'
import { decryptApiKey } from '../src/services/integrations/encryption'
import { createProgressOutboxWorker } from '../src/services/federation/progressOutboxWorker'

let V: Home // viewer ("Main House")
let S: Home // source ("Cabin")
let alice: { id: string; cookie: string }
let sourceNodeId: string // S as known to V
let credential: string // relationship credential held by V (decrypted for assertions only)
let inviteToken: string
let filmsLibOnV: string
let privateLibOnV: string
const seen: string[] = [] // every response body an ordinary member's browser saw
const seenAdmin: string[] = [] // admin responses (admins legitimately see Home addresses they configured)

async function asAlice(method: 'GET' | 'PUT' | 'POST', url: string, payload?: object, headers: Record<string, string> = {}) {
  const res = await inject(V, method, url, { cookie: alice.cookie, payload, headers })
  const ct = String(res.headers['content-type'] ?? '')
  if (!ct.startsWith('video') && !ct.includes('octet')) seen.push(res.body)
  return res
}
async function asAdmin(h: Home, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) {
  const res = await inject(h, method, url, { cookie: h.adminCookie, payload })
  seenAdmin.push(res.body)
  return res
}
async function until<T>(fn: () => Promise<T | undefined | false>, ms = 8000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v as T
    if (Date.now() > end) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 50))
  }
}
const idOf = async (h: Home, title: string) => (await h.db.select({ id: mediaItems.id }).from(mediaItems).where(eq(mediaItems.title, title)))[0]?.id as string
const solarisPath = () => join(S.testDir, 'films', 'Solaris (1972)', 'Solaris (1972).mp4')

beforeAll(async () => {
  V = await startHome('inviteV', 'Main House')
  S = await startHome('inviteS', 'Cabin')

  synth(solarisPath(), 3)
  synth(join(S.testDir, 'private', 'Hidden Gem (2001)', 'Hidden Gem (2001).mp4'), 4)
  synth(join(V.testDir, 'films', 'Dune (2021)', 'Dune (2021).mp4'), 1)
  const sFilms = await createLocalLibrary(S.db, S.localNodeId, 'Films', join(S.testDir, 'films'))
  const sPrivate = await createLocalLibrary(S.db, S.localNodeId, 'Private', join(S.testDir, 'private'))
  const vFilms = await createLocalLibrary(V.db, V.localNodeId, 'Films', join(V.testDir, 'films'))
  await scanHome(S, sFilms); await scanHome(S, sPrivate); await scanHome(V, vFilms)
  alice = await createUser(V.db, V.app, 'alice')
  await grant(V.db, vFilms, alice.id)
}, 60_000)

afterAll(async () => {
  await disposeHome(V)
  await disposeHome(S)
})

describe('Invitation pairing over real HTTP', () => {
  it('1. Create an invitation on the source Home', async () => {
    // (The creating admin legitimately sees the invitation once; it is excluded from the leak scan.)
    const res = await inject(S, 'POST', '/api/v1/trusted-home-invites', { cookie: S.adminCookie, payload: { label: 'Main House' } })
    expect(res.statusCode).toBe(200)
    inviteToken = res.json().data.invite.token
    expect(inviteToken).toMatch(/^[0-9a-f]{64}$/)
    ;(globalThis as { __compact?: string }).__compact = res.json().data.compact
  })

  it('2. Verification is non-consuming and grants nothing', async () => {
    const v = await http(S, 'POST', '/api/v1/federation/invites/verify', { Authorization: `Bearer ${inviteToken}` })
    expect(v.status).toBe(200)
    expect(v.json.data.valid).toBe(true)
    // Still unused:
    const [inv] = await S.db.select().from(trustedHomeInvites)
    expect(inv.used_at).toBeNull()
    // The invitation token cannot reach any federation data.
    for (const path of ['/api/v1/federation/health', '/api/v1/federation/capabilities', '/api/v1/federation/catalog']) {
      expect((await http(S, 'GET', path, { Authorization: `Bearer ${inviteToken}` })).status).toBe(401)
    }
  })

  it('3-4. The other Home redeems it and the relationship is established', async () => {
    const compact = (globalThis as { __compact?: string }).__compact!
    const res = await asAdmin(V, 'POST', '/api/v1/trusted-homes/accept-invite', { invite: compact, syncNow: true })
    expect(res.statusCode, res.body).toBe(200)
    const data = res.json().data
    expect(data.connected).toBe(true)
    expect(data.connection_status).toBe('online')
    expect(data.sync_warning).toBeUndefined()
    expect(data.sync_result.items_synced).toBeGreaterThan(0)
    sourceNodeId = data.node_id

    // The viewer stored a dedicated credential (encrypted) — not the invitation token.
    const [node] = await V.db.select().from(nodes).where(eq(nodes.id, sourceNodeId))
    expect(node.pairing_origin).toBe('invite')
    credential = decryptApiKey(node.api_token_encrypted!, V.testDir)
    expect(credential).toMatch(/^[0-9a-f]{64}$/)
    expect(credential).not.toBe(inviteToken)

    // The source created exactly one peer relationship bound to the viewer's node id.
    const peers = (await S.db.select().from(nodes)).filter((n) => n.pairing_origin === 'inbound_invite')
    expect(peers).toHaveLength(1)
    expect(peers[0].id).toBe(V.localNodeId)
    expect(peers[0].federation_token_hash).not.toBeNull()
    // The source never had to create or disclose its Home-wide federation token.
    const [sLocal] = await S.db.select().from(nodes).where(eq(nodes.id, S.localNodeId))
    expect(sLocal.federation_token_hash).toBeNull()
  })

  it('5. The relationship credential authenticates health and capabilities', async () => {
    for (const path of ['/api/v1/federation/health', '/api/v1/federation/capabilities']) {
      expect((await http(S, 'GET', path, { Authorization: `Bearer ${credential}` })).status).toBe(200)
    }
    // …and the single-use invitation is spent.
    const again = await http(S, 'POST', '/api/v1/federation/invites/verify', { Authorization: `Bearer ${inviteToken}` })
    expect(again.status).toBe(403)
    const list = (await asAdmin(S, 'GET', '/api/v1/trusted-home-invites')).json().data
    expect(list[0].status).toBe('accepted')
  })

  it('6. Libraries stay inaccessible until granted', async () => {
    const remoteLibs = await V.db.select().from(libraries).where(eq(libraries.node_id, sourceNodeId))
    expect(remoteLibs).toHaveLength(2) // the catalog was synchronised…
    filmsLibOnV = remoteLibs.find((l) => l.name === 'Films')!.id
    privateLibOnV = remoteLibs.find((l) => l.name === 'Private')!.id

    // …but alice has no grant on either remote library.
    const search = (await asAlice('GET', '/api/v1/search?q=solaris')).json().data.items
    expect(search).toHaveLength(0)
    const solaris = await idOf(V, 'Solaris')
    expect([403, 404]).toContain((await asAlice('GET', `/api/v1/media/${solaris}/playback-source`)).statusCode)
    expect([403, 404]).toContain((await asAlice('GET', `/api/v1/media/${solaris}`)).statusCode)
    expect([403, 404]).toContain((await asAlice('PUT', `/api/v1/watchstate/${solaris}`, { position_seconds: 5, duration_seconds: 100 })).statusCode)
  })

  it('7-9. After a grant the authorised catalog is discoverable; other libraries stay hidden', async () => {
    await grant(V.db, filmsLibOnV, alice.id)
    const sync = await asAdmin(V, 'POST', `/api/v1/nodes/${sourceNodeId}/sync`)
    expect(sync.statusCode, sync.body).toBe(200)

    const sol = (await asAlice('GET', '/api/v1/search?q=solaris')).json().data.items
    expect(sol).toHaveLength(1)
    expect(sol[0]).toMatchObject({ remote: true, available: true })
    expect((await asAlice('GET', '/api/v1/search?q=hidden')).json().data.items).toHaveLength(0)
    const hidden = await idOf(V, 'Hidden Gem')
    expect([403, 404]).toContain((await asAlice('GET', `/api/v1/media/${hidden}/playback-source`)).statusCode)
    void privateLibOnV
  })

  it('10-11. Select remote media and play it through the supported proxy path', async () => {
    const solaris = await idOf(V, 'Solaris')
    const sources = (await asAlice('GET', `/api/v1/media/${solaris}/sources`)).json().data
    expect(sources.chosen).toMatchObject({ mediaItemId: solaris, local: false, home: 'Cabin' })

    const src = (await asAlice('GET', `/api/v1/media/${solaris}/playback-source`)).json().data.source
    expect(src.code).toBe('remote_direct')
    expect(src.streamUrl).toBe(`/api/v1/nodes/${sourceNodeId}/media/${solaris}/stream`)
    const res = await asAlice('GET', src.streamUrl, undefined, { range: 'bytes=100-1123' })
    expect(res.statusCode).toBe(206)
    expect(Buffer.compare(res.rawPayload, readFileSync(solarisPath()).subarray(100, 1124))).toBe(0)
  })

  it('12-14. Progress is recorded, pushed through the durable outbox and read back', async () => {
    const solaris = await idOf(V, 'Solaris')
    // Bilateral opt-in — both Homes must agree.
    expect((await asAdmin(V, 'PATCH', `/api/v1/nodes/${sourceNodeId}/settings`, { progressSyncEnabled: true, allowProgressPush: true })).statusCode).toBe(200)
    expect((await asAdmin(S, 'PATCH', `/api/v1/nodes/${V.localNodeId}/settings`, { progressSyncEnabled: true, allowProgressPush: true, allowProgressReceive: true })).statusCode).toBe(200)
    expect((await asAdmin(S, 'PATCH', `/api/v1/nodes/${S.localNodeId}/settings`, { allowProgressReceive: true })).statusCode).toBe(200)

    expect((await asAlice('PUT', `/api/v1/watchstate/${solaris}`, { position_seconds: 300, duration_seconds: 6000, completed: false })).statusCode).toBe(200)

    const worker = createProgressOutboxWorker(V.db, { intervalMs: 100, maxAttempts: 3, requestTimeoutMs: 5000, dataDir: V.testDir })
    worker.start()
    try {
      const row = await until(async () => {
        const [r] = await V.db.select().from(federatedProgressOutbox)
        return r && r.status === 'synced' ? r : undefined
      })
      expect(row.node_id).toBe(sourceNodeId)
    } finally {
      await worker.stop()
    }
    // The source stored it against the *bound* peer (the relationship), not a header claim.
    const stored = await S.db.select().from(remoteWatchProgress)
    expect(stored).toHaveLength(1)
    expect(stored[0].source_node_id).toBe(V.localNodeId)

    const remote = await asAlice('GET', `/api/v1/nodes/${sourceNodeId}/media/${solaris}/remote-progress`)
    expect(remote.statusCode, remote.body).toBe(200)
    expect(remote.json().data.available).toBe(true)
    expect(remote.json().data.positionSeconds).toBe(300)
  })

  it('15-16. Resume and return to the personalised Home', async () => {
    const solaris = await idOf(V, 'Solaris')
    const ws = (await asAlice('GET', `/api/v1/watchstate/${solaris}`)).json().data
    expect(ws.position_seconds).toBe(300)
    const rows = (await asAlice('GET', '/api/v1/home')).json().data.rows as Array<{ id: string; items: Array<{ id: string }> }>
    expect(rows.find((r) => r.id === 'continue')?.items.map((i) => i.id)).toContain(solaris)
  })

  it('17-20. Source offline degrades gracefully and connectivity recovers', async () => {
    const solaris = await idOf(V, 'Solaris')
    await stopHome(S)
    const down = await asAdmin(V, 'POST', `/api/v1/nodes/${sourceNodeId}/test`)
    expect(down.json().data.online).toBe(false)

    const card = (await asAlice('GET', '/api/v1/search?q=solaris')).json().data.items[0]
    expect(card.available).toBe(false)
    expect((await asAlice('GET', `/api/v1/media/${solaris}/sources`)).json().data.chosen).toBeNull()
    const dune = await idOf(V, 'Dune')
    const duneSrc = (await asAlice('GET', `/api/v1/media/${dune}/playback-source`)).json().data.source
    expect((await asAlice('GET', duneSrc.streamUrl, undefined, { range: 'bytes=0-15' })).statusCode).toBe(206)
    expect((await asAlice('GET', '/api/v1/home')).statusCode).toBe(200)

    await restartHome(S)
    const up = await asAdmin(V, 'POST', `/api/v1/nodes/${sourceNodeId}/test`)
    expect(up.json().data.online).toBe(true)
    const back = (await asAlice('GET', `/api/v1/media/${solaris}/sources`)).json().data
    expect(back.chosen).toMatchObject({ local: false, home: 'Cabin' })
    const stream = (await asAlice('GET', `/api/v1/media/${solaris}/playback-source`)).json().data.source
    expect((await asAlice('GET', stream.streamUrl, undefined, { range: 'bytes=0-15' })).statusCode).toBe(206)
  })

  it('21-22. Revoking the relationship invalidates its credential everywhere', async () => {
    const solaris = await idOf(V, 'Solaris')
    const revoke = await asAdmin(S, 'POST', `/api/v1/nodes/${V.localNodeId}/revoke-relationship`)
    expect(revoke.statusCode).toBe(200)
    // Idempotent.
    expect((await asAdmin(S, 'POST', `/api/v1/nodes/${V.localNodeId}/revoke-relationship`)).statusCode).toBe(200)

    for (const path of ['/api/v1/federation/health', '/api/v1/federation/capabilities', '/api/v1/federation/catalog']) {
      expect((await http(S, 'GET', path, { Authorization: `Bearer ${credential}` })).status).toBe(401)
    }
    expect((await http(S, 'POST', '/api/v1/federation/playback-intent', { Authorization: `Bearer ${credential}` }, { mediaItemId: solaris })).status).toBe(401)
    expect((await http(S, 'PUT', `/api/v1/federation/media/${solaris}/watch-progress`, { Authorization: `Bearer ${credential}` }, { positionSeconds: 1, updatedAt: new Date().toISOString() })).status).toBe(401)

    // The viewer sees a calm "unavailable", not a raw upstream error.
    const test = await asAdmin(V, 'POST', `/api/v1/nodes/${sourceNodeId}/test`)
    expect(test.json().data.online).toBe(false)
    const src = (await asAlice('GET', `/api/v1/media/${solaris}/playback-source`)).json().data
    expect(src.source?.code).not.toBe('remote_direct')

    // Queued progress after revocation is abandoned with an auth failure — never silently applied.
    await asAlice('PUT', `/api/v1/watchstate/${solaris}`, { position_seconds: 400, duration_seconds: 6000 })
    const worker = createProgressOutboxWorker(V.db, { intervalMs: 100, maxAttempts: 3, requestTimeoutMs: 5000, dataDir: V.testDir })
    worker.start()
    try {
      const row = await until(async () => {
        const [r] = await V.db.select().from(federatedProgressOutbox)
        return r && (r.status === 'abandoned' || r.status === 'failed') ? r : undefined
      })
      expect(row.last_error_code).toBe('auth_failed')
    } finally {
      await worker.stop()
    }
    const [peer] = await S.db.select().from(nodes).where(eq(nodes.id, V.localNodeId))
    expect(peer.relationship_revoked_at).not.toBeNull()
    expect(peer.federation_token_hash).toBeNull()
    expect((await S.db.select().from(remoteWatchProgress))[0].position_seconds).toBe(300)
  })

  it('never leaked a credential, invitation token, address or path — to browsers or the audit trail', async () => {
    const all = seen.join('\n')
    for (const secret of [credential, inviteToken, S.testDir, V.testDir, S.url]) expect(all).not.toContain(secret)
    expect(all).not.toMatch(/api_token|federation_token_hash|Bearer /i)
    // Admins may see addresses, but never credential material or paths.
    const adminAll = seenAdmin.join('\n')
    for (const secret of [credential, inviteToken, S.testDir, V.testDir]) expect(adminAll).not.toContain(secret)
    expect(adminAll).not.toMatch(/Bearer |federation_token_hash|api_token_encrypted/i)

    const audit = JSON.stringify([...(await S.db.select().from(trustedHomeAuditEvents)), ...(await V.db.select().from(trustedHomeAuditEvents))])
    for (const secret of [credential, inviteToken, S.testDir, V.testDir, S.url, V.url]) expect(audit).not.toContain(secret)
    const hashes = (await S.db.select({ h: nodes.federation_token_hash }).from(nodes)).map((n) => n.h).filter(Boolean) as string[]
    for (const h of hashes) expect(audit).not.toContain(h)
    const actions = (await S.db.select().from(trustedHomeAuditEvents)).map((e) => e.action)
    expect(actions).toEqual(expect.arrayContaining(['invite_created', 'invite_redeemed', 'relationship_established', 'relationship_revoked']))
  })
})
