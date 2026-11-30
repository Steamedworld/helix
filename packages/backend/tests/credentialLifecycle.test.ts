/**
 * Relationship credential lifecycle — REAL HTTP, independent Helix instances.
 *
 *   S  source Home   V, W  Homes that connected to S with invitations
 *
 * Rotation (recovery-safe two-phase), concurrent / interrupted / replayed / unauthorised
 * operations, deferred revocation, and in-flight stream termination.
 * SIMULATED multi-instance rehearsal on one machine — not physical deployment qualification.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { join } from 'path'
import { eq } from 'drizzle-orm'
import { createLocalLibrary } from './helpers/fixtures'
import { startHome, stopHome, restartHome, disposeHome, synth, scanHome, inject, http, type Home } from './helpers/twoHomes'
import { nodes, mediaItems, mediaFiles, pendingRemoteRevocations, trustedHomeAuditEvents } from '../src/db/schema'
import { decryptApiKey } from '../src/services/integrations/encryption'
import { rotateCredential, retryRevocation, processDueRevocations, MAX_REVOCATION_ATTEMPTS, resumeInterruptedRotations } from '../src/services/federation/credentialLifecycle'
import { ROTATION_WINDOW_MS, hashCredential } from '../src/services/federation/relationships'
import { terminatePeerStreams, trackPeerStream } from '../src/services/federation/activeStreams'

let S: Home, V: Home, W: Home
let sLib: string
let vSrc: string, wSrc: string // S as known to V and W
let solarisId: string
const bearer = (c: string) => ({ Authorization: `Bearer ${c}` })
const admin = (h: Home, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  inject(h, method, url, { cookie: h.adminCookie, payload })
const cred = async (viewer: Home, srcId: string) => {
  const [n] = await viewer.db.select().from(nodes).where(eq(nodes.id, srcId))
  return decryptApiKey(n.api_token_encrypted!, viewer.testDir)
}
const catalogStatus = async (c: string) => (await http(S, 'GET', '/api/v1/federation/catalog', bearer(c))).status
const peerRow = async (id: string) => (await S.db.select().from(nodes).where(eq(nodes.id, id)))[0]

async function pair(viewer: Home, label: string): Promise<string> {
  const inv = await admin(S, 'POST', '/api/v1/trusted-home-invites', { label })
  const res = await admin(viewer, 'POST', '/api/v1/trusted-homes/accept-invite', { invite: inv.json().data.compact, syncNow: false })
  expect(res.statusCode, res.body).toBe(200)
  return res.json().data.node_id as string
}

beforeAll(async () => {
  S = await startHome('credS', 'Cabin')
  V = await startHome('credV', 'House V')
  W = await startHome('credW', 'House W')
  synth(join(S.testDir, 'films', 'Solaris (1972)', 'Solaris (1972).mp4'), 3)
  sLib = await createLocalLibrary(S.db, S.localNodeId, 'Films', join(S.testDir, 'films'))
  await scanHome(S, sLib)
  solarisId = (await S.db.select({ id: mediaItems.id }).from(mediaItems).where(eq(mediaItems.title, 'Solaris')))[0].id
  vSrc = await pair(V, 'V')
  wSrc = await pair(W, 'W')
  for (const h of [V, W]) await admin(S, 'PUT', `/api/v1/nodes/${h.localNodeId}/sharing/libraries/${sLib}`, { canPlay: true })
}, 90_000)

afterAll(async () => {
  await Promise.all([disposeHome(S), disposeHome(V), disposeHome(W)])
})

describe('Rotation', () => {
  it('replaces the credential; the old one stops working only once the new one is confirmed', async () => {
    const before = await cred(V, vSrc)
    expect(await catalogStatus(before)).toBe(200)

    const res = await admin(V, 'POST', `/api/v1/nodes/${vSrc}/rotate-credential`)
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().data).toEqual({ state: 'rotated' })
    // Nothing secret in the browser response.
    expect(res.body).not.toMatch(/[0-9a-f]{64}/)

    const after = await cred(V, vSrc)
    expect(after).toMatch(/^[0-9a-f]{64}$/)
    expect(after).not.toBe(before)
    expect(await catalogStatus(before)).toBe(401) // superseded credential is dead
    expect(await catalogStatus(after)).toBe(200)

    // Correct relationship binding: still V's relationship (not W's), pending state cleared.
    const peer = await peerRow(V.localNodeId)
    expect(peer.pending_credential_hash).toBeNull()
    expect(peer.credential_rotated_at).not.toBeNull()
    expect(peer.federation_token_hash).toBe(hashCredential(after))

    // The node record the browser sees has no rotation internals and a safe state label.
    const list = await admin(V, 'GET', '/api/v1/nodes')
    expect(list.body).not.toMatch(/pending_token_encrypted|pending_credential|api_token_encrypted|federation_token_hash/)
    const mine = list.json().data.find((n: { id: string }) => n.id === vSrc)
    expect(mine.credentialState).toBe('active')
  })

  it('the Home-wide token, invitation tokens, other peers and anonymous callers cannot rotate or confirm', async () => {
    const homeToken = (await admin(S, 'POST', '/api/v1/federation/token')).json().data.token as string
    const vCred = await cred(V, vSrc)
    const wCred = await cred(W, wSrc)
    for (const c of [homeToken, 'f'.repeat(64), '']) {
      expect((await http(S, 'POST', '/api/v1/federation/relationship/rotate', c ? bearer(c) : {})).status).toBe(401)
      expect((await http(S, 'POST', '/api/v1/federation/relationship/rotate/confirm', c ? bearer(c) : {})).status).toBe(401)
    }
    // W proposing does not let V (or anyone) confirm W's proposal with their own credential.
    const proposal = (await http(S, 'POST', '/api/v1/federation/relationship/rotate', bearer(wCred))).json.data.credential as string
    // V presenting its own credential can never activate W's proposal (that call is only V's idempotent replay).
    await http(S, 'POST', '/api/v1/federation/relationship/rotate/confirm', bearer(vCred))
    const wPeer = await peerRow(W.localNodeId)
    expect(wPeer.pending_credential_hash).toBe(hashCredential(proposal))
    expect(wPeer.federation_token_hash).toBe(hashCredential(wCred))
    // The proposal authenticates nothing but its own confirmation.
    expect(await catalogStatus(proposal)).toBe(401)
    expect((await http(S, 'GET', '/api/v1/federation/health', bearer(proposal))).status).toBe(401)
    // W's existing credential is untouched until it confirms.
    expect(await catalogStatus(wCred)).toBe(200)
    // (W's unconfirmed proposal just expires; it never replaces anything.)
  })

  it('a lost proposal response changes nothing: the old credential keeps working and the proposal expires', async () => {
    const vCred = await cred(V, vSrc)
    const proposal = (await http(S, 'POST', '/api/v1/federation/relationship/rotate', bearer(vCred))).json.data.credential as string
    expect(await catalogStatus(vCred)).toBe(200) // old still valid
    // The window is bounded: after it, the proposal cannot confirm and V's credential stays in force.
    await S.db.update(nodes).set({ pending_credential_expires_at: Date.now() - 1 }).where(eq(nodes.id, V.localNodeId))
    expect((await http(S, 'POST', '/api/v1/federation/relationship/rotate/confirm', bearer(proposal))).status).toBe(401)
    expect(await catalogStatus(vCred)).toBe(200)
  })

  it('interrupted after the replacement was stored: re-running resumes and confirms', async () => {
    const vCred = await cred(V, vSrc)
    // Simulate a crash between "replacement stored" and "confirm": run phase 1 by hand.
    const proposal = (await http(S, 'POST', '/api/v1/federation/relationship/rotate', bearer(vCred))).json.data.credential as string
    const { encryptApiKey } = await import('../src/services/integrations/encryption')
    await V.db.update(nodes).set({
      pending_token_encrypted: encryptApiKey(proposal, V.testDir), rotation_state: 'in_progress', rotation_started_at: Date.now(),
    }).where(eq(nodes.id, vSrc))
    const state = (await admin(V, 'GET', '/api/v1/nodes')).json().data.find((n: { id: string }) => n.id === vSrc)
    expect(state.credentialState).toBe('rotation_in_progress')

    expect(await catalogStatus(vCred)).toBe(200) // still working during the window
    const res = await rotateCredential(V.db, V.testDir, vSrc)
    expect(res).toEqual({ state: 'rotated' })
    expect(await cred(V, vSrc)).toBe(proposal)
    expect(await catalogStatus(vCred)).toBe(401)
    expect(await catalogStatus(proposal)).toBe(200)
  })

  it('the source activated but the confirmation response was lost: resume is idempotent', async () => {
    const vCred = await cred(V, vSrc)
    const proposal = (await http(S, 'POST', '/api/v1/federation/relationship/rotate', bearer(vCred))).json.data.credential as string
    const { encryptApiKey } = await import('../src/services/integrations/encryption')
    await V.db.update(nodes).set({ pending_token_encrypted: encryptApiKey(proposal, V.testDir), rotation_state: 'in_progress', rotation_started_at: Date.now() }).where(eq(nodes.id, vSrc))
    // Source side confirms, but V never hears back and still holds the (now dead) old credential.
    expect((await http(S, 'POST', '/api/v1/federation/relationship/rotate/confirm', bearer(proposal))).status).toBe(200)
    expect(await catalogStatus(await cred(V, vSrc))).toBe(401)

    expect(await rotateCredential(V.db, V.testDir, vSrc)).toEqual({ state: 'rotated' })
    expect(await catalogStatus(await cred(V, vSrc))).toBe(200)
  })

  it('replayed confirmations are harmless; replaying a superseded credential is refused', async () => {
    const active = await cred(V, vSrc)
    expect((await http(S, 'POST', '/api/v1/federation/relationship/rotate/confirm', bearer(active))).status).toBe(200) // idempotent
    // After the replay window, an active credential can no longer be "confirmed" as a rotation.
    await S.db.update(nodes).set({ credential_rotated_at: Date.now() - ROTATION_WINDOW_MS - 1000 }).where(eq(nodes.id, V.localNodeId))
    expect((await http(S, 'POST', '/api/v1/federation/relationship/rotate/confirm', bearer(active))).status).toBe(401)
    expect(await catalogStatus(active)).toBe(200) // …without affecting the credential itself
  })

  it('concurrent rotation attempts leave exactly one winner and one working credential', async () => {
    const c = await cred(V, vSrc)
    const [a, b] = await Promise.all([
      http(S, 'POST', '/api/v1/federation/relationship/rotate', bearer(c)),
      http(S, 'POST', '/api/v1/federation/relationship/rotate', bearer(c)),
    ])
    const pa = a.json.data.credential as string, pb = b.json.data.credential as string
    expect(pa).not.toBe(pb)
    const confirms = await Promise.all([pa, pb].map((p) => http(S, 'POST', '/api/v1/federation/relationship/rotate/confirm', bearer(p))))
    expect(confirms.filter((r) => r.status === 200)).toHaveLength(1)
    const winner = confirms[0].status === 200 ? pa : pb
    expect(await catalogStatus(winner)).toBe(200)
    expect(await catalogStatus(c)).toBe(401)
    // Re-sync V's stored credential through the supported path: the viewer recovers by rotating again
    // using the winning credential (a viewer that lost the race holds a dead credential and is shown "rejected").
    await V.db.update(nodes).set({ api_token_encrypted: (await import('../src/services/integrations/encryption')).encryptApiKey(winner, V.testDir) }).where(eq(nodes.id, vSrc))
    expect(await rotateCredential(V.db, V.testDir, vSrc)).toEqual({ state: 'rotated' })
  })

  it('an unreachable source reports a failed rotation without touching the credential', async () => {
    const before = await cred(V, vSrc)
    await stopHome(S)
    const res = await admin(V, 'POST', `/api/v1/nodes/${vSrc}/rotate-credential`)
    expect(res.json().data).toEqual({ state: 'failed', reason: 'source_unreachable' })
    expect(await cred(V, vSrc)).toBe(before)
    const state = (await admin(V, 'GET', '/api/v1/nodes')).json().data.find((n: { id: string }) => n.id === vSrc)
    expect(state.credentialState).toBe('rotation_failed')
    await restartHome(S)
    expect(await catalogStatus(before)).toBe(200)
    // A later attempt succeeds.
    expect((await admin(V, 'POST', `/api/v1/nodes/${vSrc}/rotate-credential`)).json().data.state).toBe('rotated')
  })

  it('rotation is refused for a revoked relationship and for non-invitation connections', async () => {
    // Home-wide-token (legacy) nodes cannot rotate.
    const id = 'legacy-0000000000000000002'
    await V.db.insert(nodes).values({ id, name: 'Legacy', kind: 'remote', status: 'unknown', created_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    expect((await admin(V, 'POST', `/api/v1/nodes/${id}/rotate-credential`)).statusCode).toBe(409)
    expect((await admin(V, 'GET', '/api/v1/nodes')).json().data.find((n: { id: string }) => n.id === id).credentialState).toBe('legacy')
    // Only administrators may rotate.
    expect((await inject(V, 'POST', `/api/v1/nodes/${vSrc}/rotate-credential`)).statusCode).toBe(401)
  })

  it('stale in-progress rotations are surfaced as failed, never left dangling', async () => {
    await V.db.update(nodes).set({ rotation_state: 'in_progress', rotation_started_at: Date.now() - ROTATION_WINDOW_MS - 5000, pending_token_encrypted: 'x' }).where(eq(nodes.id, vSrc))
    await resumeInterruptedRotations(V.db, V.testDir)
    const [n] = await V.db.select().from(nodes).where(eq(nodes.id, vSrc))
    expect(n.rotation_state).toBe('failed')
    expect(n.pending_token_encrypted).toBeNull()
    await V.db.update(nodes).set({ rotation_state: null }).where(eq(nodes.id, vSrc))
  })
})

describe('Revocation', () => {
  it('source-initiated revocation: credential, signed URLs and reconnection attempts all fail; viewer shows it rejected', async () => {
    const live = await cred(W, wSrc)
    const intent = await http(S, 'POST', '/api/v1/federation/playback-intent', bearer(live), { mediaItemId: solarisId })
    expect(intent.json.data.status).toBe('ready')

    expect((await admin(S, 'POST', `/api/v1/nodes/${W.localNodeId}/revoke-relationship`)).statusCode).toBe(200)
    expect((await fetch(intent.json.data.streamUrl, { headers: { range: 'bytes=0-9' } })).status).toBe(404) // signed URL denied at once
    expect(await catalogStatus(live)).toBe(401)
    // Reconnection with the revoked credential — and rotating it — are refused.
    expect((await http(S, 'POST', '/api/v1/federation/relationship/rotate', bearer(live))).status).toBe(401)
    expect((await http(S, 'POST', '/api/v1/federation/relationship/rotate/confirm', bearer(live))).status).toBe(401)
    const sync = await admin(W, 'POST', `/api/v1/nodes/${wSrc}/sync`)
    expect(sync.statusCode).toBeGreaterThanOrEqual(400)
    const state = (await admin(W, 'GET', '/api/v1/nodes')).json().data.find((n: { id: string }) => n.id === wSrc)
    expect(state.credentialState).toBe('credential_rejected')
    // Source-side diagnostics label it revoked.
    const peer = (await admin(S, 'GET', '/api/v1/nodes')).json().data.find((n: { id: string }) => n.id === W.localNodeId)
    expect(peer.credentialState).toBe('revoked')
  })

  it('an in-flight transfer is ended when the grant is withdrawn', async () => {
    synth(join(S.testDir, 'films', 'Big (2000)', 'Big (2000).mp4'), 9, 48 * 1024 * 1024)
    await scanHome(S, sLib)
    const bigId = (await S.db.select({ id: mediaItems.id }).from(mediaItems).where(eq(mediaItems.title, 'Big')))[0].id
    const c = await cred(V, vSrc)
    const res = await fetch(`${S.url}/api/v1/federation/media/${bigId}/stream`, { headers: bearer(c) })
    expect(res.status).toBe(200)
    const reader = res.body!.getReader()
    let received = (await reader.read()).value?.length ?? 0 // read one chunk, then stop reading
    await new Promise((r) => setTimeout(r, 100))
    await admin(S, 'DELETE', `/api/v1/nodes/${V.localNodeId}/sharing/libraries/${sLib}`)
    let ended = false
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) { ended = true; break }
        received += value?.length ?? 0
      }
    } catch { ended = true }
    expect(ended).toBe(true)
    expect(received).toBeLessThan(48 * 1024 * 1024) // truncated: the transfer was cut, not completed
    await admin(S, 'PUT', `/api/v1/nodes/${V.localNodeId}/sharing/libraries/${sLib}`, { canPlay: true })
  }, 30_000)

  it('the stream registry only ends what it tracks', () => {
    let ended = 0
    const untrack = trackPeerStream('p1', 'libA', () => { ended++ })
    trackPeerStream('p1', 'libB', () => { ended++ })
    expect(terminatePeerStreams('p1', 'libA')).toBe(1)
    untrack()
    expect(terminatePeerStreams('p1')).toBe(1)
    expect(terminatePeerStreams('nobody')).toBe(0)
    expect(ended).toBe(2)
  })

  it('viewer disconnect with an unreachable source is PENDING, never reported as confirmed, and later confirms', async () => {
    const live = await cred(V, vSrc)
    expect(await catalogStatus(live)).toBe(200)
    await stopHome(S)
    const res = await admin(V, 'DELETE', `/api/v1/nodes/${vSrc}`)
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().data.remoteRevocation).toBe('pending')
    expect(res.body).not.toContain(live)

    const queue = (await admin(V, 'GET', '/api/v1/nodes/pending-revocations')).json().data
    expect(queue).toHaveLength(1)
    expect(queue[0]).toMatchObject({ homeName: 'Cabin', state: 'pending', attempts: 1, lastErrorCode: 'source_unreachable' })
    expect(JSON.stringify(queue)).not.toMatch(/credential|[0-9a-f]{64}|127\.0\.0\.1/)

    // Still unreachable: a retry stays pending (bounded backoff), the credential is still valid at the source.
    expect((await admin(V, 'POST', `/api/v1/nodes/pending-revocations/${queue[0].id}/retry`)).json().data.state).toBe('pending')
    await restartHome(S)
    expect(await catalogStatus(live)).toBe(200) // proves the revocation had NOT happened

    // The worker retries when due and confirms.
    await V.db.update(pendingRemoteRevocations).set({ next_attempt_at: Date.now() - 1 })
    expect(await processDueRevocations(V.db, V.testDir)).toBe(1)
    expect(await catalogStatus(live)).toBe(401)
    const [row] = await V.db.select().from(pendingRemoteRevocations)
    expect(row.state).toBe('confirmed')
    expect(row.credential_encrypted).toBeNull() // credential material dropped once settled
    expect((await peerRow(V.localNodeId)).relationship_revoked_at).not.toBeNull()
  })

  it('a revocation that never reaches the source is abandoned visibly, not silently dropped', async () => {
    const now = Date.now()
    await V.db.insert(pendingRemoteRevocations).values({
      id: 'abandon-1', home_name: 'Gone', base_url: 'http://127.0.0.1:1', credential_encrypted: (await import('../src/services/integrations/encryption')).encryptApiKey('a'.repeat(64), V.testDir),
      state: 'pending', attempts: MAX_REVOCATION_ATTEMPTS - 1, next_attempt_at: now - 1, last_error_code: 'source_unreachable', created_at: now, updated_at: now,
    })
    expect(await retryRevocation(V.db, V.testDir, 'abandon-1')).toBe('abandoned')
    const [row] = await V.db.select().from(pendingRemoteRevocations).where(eq(pendingRemoteRevocations.id, 'abandon-1'))
    expect(row.state).toBe('abandoned')
    expect(row.credential_encrypted).toBeNull()
    expect(await retryRevocation(V.db, V.testDir, 'nope')).toBe('missing')
  })

  it('diagnostics summarise relationship health with safe labels only', async () => {
    const d = (await admin(V, 'GET', '/api/v1/admin/sync-diagnostics')).json().data.relationships
    expect(d.disconnectAbandoned).toBeGreaterThanOrEqual(1)
    expect(d.legacyCredentialConfigurations).toBeGreaterThanOrEqual(1)
    expect(Object.keys(d.byCredentialState).every((k) => ['active', 'rotation_in_progress', 'rotation_failed', 'revoked', 'credential_rejected', 'legacy'].includes(k))).toBe(true)
    const s = (await admin(S, 'GET', '/api/v1/admin/sync-diagnostics')).json().data.relationships
    expect(s.byCredentialState.revoked).toBeGreaterThanOrEqual(1) // W (and V) were revoked
    expect(s.sharing.grants).toBe(0) // both peers were revoked, which withdraws every grant
    expect(JSON.stringify({ d, s })).not.toMatch(/[0-9a-f]{32}|127\.0\.0\.1|Cabin|House/)
  })

  it('rotation and revocation are audited without credential material', async () => {
    await new Promise((r) => setTimeout(r, 100))
    for (const h of [S, V]) {
      const rows = await h.db.select().from(trustedHomeAuditEvents)
      const blob = JSON.stringify(rows)
      expect(blob).not.toMatch(/[0-9a-f]{64}/)
    }
    const vActions = (await V.db.select().from(trustedHomeAuditEvents)).map((r) => r.action)
    expect(vActions).toEqual(expect.arrayContaining(['credential_rotation_started', 'credential_rotation_confirmed', 'credential_rotation_failed', 'remote_revocation_pending', 'remote_revocation_confirmed', 'remote_revocation_abandoned']))
    const sActions = (await S.db.select().from(trustedHomeAuditEvents)).map((r) => r.action)
    expect(sActions).toEqual(expect.arrayContaining(['credential_rotation_started', 'credential_rotation_confirmed']))
  })
})
