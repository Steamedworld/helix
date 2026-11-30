/**
 * Trusted Home invitation lifecycle — adversarial regressions over REAL HTTP.
 *
 * A source Home (S), an unrelated Home (T) and a viewer Home (V) run as independent servers.
 * Expiry, revocation, replay, concurrency, lost-response recovery, impersonation, credential
 * scope and failed-pairing cleanliness are all exercised against actual HTTP endpoints.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomBytes } from 'crypto'
import { eq } from 'drizzle-orm'
import { startHome, disposeHome, inject, http, type Home } from './helpers/twoHomes'
import { nodes, trustedHomeInvites, trustedHomeAuditEvents } from '../src/db/schema'
import { REDEMPTION_RECOVERY_WINDOW_MS, MAX_REDEMPTION_RECOVERIES } from '../src/services/federation/relationships'
import { decryptApiKey } from '../src/services/integrations/encryption'

let S: Home
let T: Home
let V: Home

const uuid = (): string => crypto.randomUUID()
const hex = () => randomBytes(32).toString('hex')

async function newInvite(label = 'test') {
  const res = await inject(S, 'POST', '/api/v1/trusted-home-invites', { cookie: S.adminCookie, payload: { label } })
  expect(res.statusCode).toBe(200)
  const d = res.json().data
  return { token: d.invite.token as string, id: d.invite.invite_id as string, compact: d.compact as string }
}

function consume(token: string, nodeId: string = uuid(), proof: string = hex(), extra: Record<string, unknown> = {}) {
  return http(S, 'POST', '/api/v1/federation/invites/consume', { Authorization: `Bearer ${token}` }, {
    connecting_home_node_id: nodeId,
    connecting_home_name: 'Peer',
    connecting_home_address: 'http://peer.example.test:3001',
    redemption_proof: proof,
    ...extra,
  })
}
const health = (cred: string, headers: Record<string, string> = {}) =>
  http(S, 'GET', '/api/v1/federation/health', { Authorization: `Bearer ${cred}`, ...headers })
const peers = async () => (await S.db.select().from(nodes)).filter((n) => n.pairing_origin === 'inbound_invite')

beforeAll(async () => {
  S = await startHome('advS', 'Source')
  T = await startHome('advT', 'Unrelated')
  V = await startHome('advV', 'Viewer')
}, 60_000)

afterAll(async () => {
  await disposeHome(S); await disposeHome(T); await disposeHome(V)
})

describe('invitation validity', () => {
  it('rejects an invalid invitation and creates nothing', async () => {
    const before = (await peers()).length
    const r = await consume('f'.repeat(64))
    expect(r.status).toBe(403)
    expect(r.json.details.code).toBe('invite_invalid')
    expect((await peers()).length).toBe(before)
  })

  it('rejects an expired invitation', async () => {
    const inv = await newInvite()
    await S.db.update(trustedHomeInvites).set({ expires_at: Date.now() - 1000 }).where(eq(trustedHomeInvites.id, inv.id))
    const r = await consume(inv.token)
    expect(r.status).toBe(403)
    expect(r.json.details.code).toBe('invite_expired')
  })

  it('rejects a revoked invitation', async () => {
    const inv = await newInvite()
    const rev = await inject(S, 'DELETE', `/api/v1/trusted-home-invites/${inv.id}`, { cookie: S.adminCookie })
    expect(rev.json().data.revoked).toBe(true)
    const r = await consume(inv.token)
    expect(r.status).toBe(403)
    expect(r.json.details.code).toBe('invite_revoked')
  })

  it('is single-use: a different party cannot replay a redeemed invitation', async () => {
    const inv = await newInvite()
    const first = await consume(inv.token)
    expect(first.status).toBe(200)
    const replay = await consume(inv.token) // new node id, new proof
    expect(replay.status).toBe(403)
    expect(replay.json.details.code).toBe('invite_used')
    // Same node id but wrong proof is also refused.
    const wrongProof = await consume(inv.token, first.json.data.relationship.caller_node_id, hex())
    expect(wrongProof.status).toBe(403)
  })
})

describe('concurrency and interrupted redemption', () => {
  it('two simultaneous redemptions create exactly one relationship', async () => {
    const inv = await newInvite()
    const before = (await peers()).length
    const results = await Promise.all(Array.from({ length: 8 }, () => consume(inv.token)))
    const wins = results.filter((r) => r.status === 200)
    expect(wins).toHaveLength(1)
    expect(results.filter((r) => r.status === 403)).toHaveLength(7)
    expect((await peers()).length).toBe(before + 1)
    const [row] = await S.db.select().from(trustedHomeInvites).where(eq(trustedHomeInvites.id, inv.id))
    expect(row.redeemed_node_id).toBe(wins[0].json.data.relationship.caller_node_id)
  })

  it('a lost response is recoverable once, by the same redeemer, with a NEW credential', async () => {
    const inv = await newInvite()
    const node = uuid()
    const proof = hex()
    const lost = await consume(inv.token, node, proof)
    const c1 = lost.json.data.relationship.credential as string // "response lost"
    expect((await health(c1)).status).toBe(200) // (a credential works until rotated…)
    // …but it was used, which closes recovery: reset to model "never used".
    await S.db.update(nodes).set({ credential_confirmed_at: null }).where(eq(nodes.id, node))

    const retry = await consume(inv.token, node, proof)
    expect(retry.status).toBe(200)
    expect(retry.json.data.recovered).toBe(true)
    const c2 = retry.json.data.relationship.credential as string
    expect(c2).not.toBe(c1)
    expect((await health(c1)).status).toBe(401) // the old credential is invalidated
    expect((await health(c2)).status).toBe(200)
    expect((await peers()).filter((p) => p.id === node)).toHaveLength(1) // still one relationship

    // Once the credential has been used, recovery is closed — no arbitrary retrieval.
    const late = await consume(inv.token, node, proof)
    expect(late.status).toBe(403)
    expect(late.json.details.code).toBe('invite_used')
  })

  it('recovery is bounded: window, attempt count and proof', async () => {
    // Expired window
    const a = await newInvite()
    const nodeA = uuid(); const proofA = hex()
    await consume(a.token, nodeA, proofA)
    await S.db.update(trustedHomeInvites).set({ used_at: Date.now() - REDEMPTION_RECOVERY_WINDOW_MS - 1000 }).where(eq(trustedHomeInvites.id, a.id))
    expect((await consume(a.token, nodeA, proofA)).status).toBe(403)

    // Attempt cap
    const b = await newInvite()
    const nodeB = uuid(); const proofB = hex()
    await consume(b.token, nodeB, proofB)
    for (let i = 0; i < MAX_REDEMPTION_RECOVERIES; i++) expect((await consume(b.token, nodeB, proofB)).status).toBe(200)
    expect((await consume(b.token, nodeB, proofB)).status).toBe(403)

    // Wrong proof for the right node
    const c = await newInvite()
    const nodeC = uuid()
    await consume(c.token, nodeC, hex())
    expect((await consume(c.token, nodeC, hex())).status).toBe(403)
  })
})

describe('failed pairing leaves no residual trust', () => {
  it('a malformed request does not consume the invitation', async () => {
    const inv = await newInvite()
    const before = (await peers()).length
    const bad = await http(S, 'POST', '/api/v1/federation/invites/consume', { Authorization: `Bearer ${inv.token}` }, { connecting_home_name: 'No identity' })
    expect(bad.status).toBe(400)
    expect((await peers()).length).toBe(before)
    const [row] = await S.db.select().from(trustedHomeInvites).where(eq(trustedHomeInvites.id, inv.id))
    expect(row.used_at).toBeNull()
    // …and it is still redeemable.
    expect((await consume(inv.token)).status).toBe(200)
  })

  it('a node id that is already connected is refused atomically — the invitation stays unused', async () => {
    const existing = uuid()
    const now = new Date().toISOString()
    await S.db.insert(nodes).values({ id: existing, name: 'Already here', kind: 'remote', status: 'unknown', created_at: now, updated_at: now })
    const inv = await newInvite()
    const r = await consume(inv.token, existing)
    expect(r.status).toBe(409)
    const [row] = await S.db.select().from(trustedHomeInvites).where(eq(trustedHomeInvites.id, inv.id))
    expect(row.used_at).toBeNull()
    expect(row.redeemed_node_id).toBeNull()
    // The existing row was not converted into a relationship.
    const [still] = await S.db.select().from(nodes).where(eq(nodes.id, existing))
    expect(still.pairing_origin).toBeNull()
    expect(still.federation_token_hash).toBeNull()
  })

  it('a Home cannot enrol itself as its own peer', async () => {
    const inv = await newInvite()
    expect((await consume(inv.token, S.localNodeId)).status).toBe(400)
  })
})

describe('credential scope', () => {
  it('a relationship credential is useless against an unrelated Home', async () => {
    const inv = await newInvite()
    const cred = (await consume(inv.token)).json.data.relationship.credential as string
    expect((await http(T, 'GET', '/api/v1/federation/health', { Authorization: `Bearer ${cred}` })).status).toBe(401)
    expect((await http(T, 'GET', '/api/v1/federation/catalog', { Authorization: `Bearer ${cred}` })).status).toBe(401)
  })

  it('cannot impersonate another Home: the credential binds the caller', async () => {
    const a = await consume((await newInvite()).token)
    const b = await consume((await newInvite()).token)
    const credA = a.json.data.relationship.credential as string
    const idB = b.json.data.relationship.caller_node_id as string
    expect((await health(credA, { 'X-Caller-Node-Id': idB })).status).toBe(403)
    expect((await health(credA, { 'X-Caller-Node-Id': a.json.data.relationship.caller_node_id })).status).toBe(200)
    const put = await http(S, 'PUT', '/api/v1/federation/media/none/watch-progress', { Authorization: `Bearer ${credA}`, 'X-Caller-Node-Id': idB }, { positionSeconds: 1, updatedAt: new Date().toISOString() })
    expect(put.status).toBe(403)
  })

  it('a relationship credential grants no administrative access', async () => {
    const cred = (await consume((await newInvite()).token)).json.data.relationship.credential as string
    for (const [m, p] of [['GET', '/api/v1/federation/token'], ['POST', '/api/v1/federation/token'], ['GET', '/api/v1/nodes'], ['GET', '/api/v1/trusted-home-invites'], ['POST', '/api/v1/trusted-home-invites']] as const) {
      const r = await http(S, m, p, { Authorization: `Bearer ${cred}` })
      expect([401, 403]).toContain(r.status)
    }
  })

  it('an expired or revoked INVITATION does not disconnect its established relationship', async () => {
    const inv = await newInvite()
    const cred = (await consume(inv.token)).json.data.relationship.credential as string
    await S.db.update(trustedHomeInvites).set({ expires_at: Date.now() - 1000 }).where(eq(trustedHomeInvites.id, inv.id))
    expect((await health(cred)).status).toBe(200)
    const rev = await inject(S, 'DELETE', `/api/v1/trusted-home-invites/${inv.id}`, { cookie: S.adminCookie })
    expect(rev.json().data).toMatchObject({ revoked: false, already_used: true })
    expect((await health(cred)).status).toBe(200)
  })

  it('revoking the relationship ends only that credential', async () => {
    const a = await consume((await newInvite()).token)
    const b = await consume((await newInvite()).token)
    const credA = a.json.data.relationship.credential as string
    const credB = b.json.data.relationship.credential as string
    const r = await inject(S, 'POST', `/api/v1/nodes/${a.json.data.relationship.caller_node_id}/revoke-relationship`, { cookie: S.adminCookie })
    expect(r.statusCode).toBe(200)
    expect((await health(credA)).status).toBe(401)
    expect((await health(credB)).status).toBe(200)
    // A revoked relationship cannot be revived with its old invitation.
    expect((await consume((await newInvite()).token, a.json.data.relationship.caller_node_id)).status).toBe(409)
  })

  it('manual (legacy Home-wide) pairing keeps working alongside relationship credentials', async () => {
    const tok = (await inject(S, 'POST', '/api/v1/federation/token', { cookie: S.adminCookie })).json().data.token as string
    expect((await health(tok)).status).toBe(200)
    expect((await http(S, 'GET', '/api/v1/federation/capabilities', { Authorization: `Bearer ${tok}` })).status).toBe(200)
    // The Home-wide token is never handed out by redemption, and cannot end a peer relationship.
    const inv = await consume((await newInvite()).token)
    expect(JSON.stringify(inv.json)).not.toContain(tok)
    expect(inv.json.data.relationship.credential).not.toBe(tok)
    expect((await http(S, 'DELETE', '/api/v1/federation/relationship', { Authorization: `Bearer ${tok}` })).status).toBe(401)
  })
})

describe('operator experience and safe errors', () => {
  it('accepting an expired invite shows a calm message — no raw upstream text, address or code path', async () => {
    const inv = await newInvite()
    await S.db.update(trustedHomeInvites).set({ expires_at: Date.now() - 1000 }).where(eq(trustedHomeInvites.id, inv.id))
    const res = await inject(V, 'POST', '/api/v1/trusted-homes/accept-invite', { cookie: V.adminCookie, payload: { invite: inv.compact } })
    expect(res.statusCode).toBe(403)
    const body = res.json()
    expect(body.error).toMatch(/expired/i)
    expect(res.body).not.toContain(S.url)
    expect(res.body).not.toContain(inv.token)
    expect((await V.db.select().from(nodes)).filter((n) => n.kind === 'remote')).toHaveLength(0)
  })

  it('an unreachable source reports a safe message and creates nothing', async () => {
    const inv = await newInvite()
    const payload = JSON.parse(Buffer.from(inv.compact.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'))
    payload.server_address = 'http://127.0.0.1:9' // closed port
    const res = await inject(V, 'POST', '/api/v1/trusted-homes/accept-invite', { cookie: V.adminCookie, payload: { invite: JSON.stringify(payload) } })
    expect(res.statusCode).toBe(502)
    expect(res.body).not.toMatch(/ECONNREFUSED|127\.0\.0\.1:9|fetch failed/i)
    expect((await V.db.select().from(nodes)).filter((n) => n.kind === 'remote')).toHaveLength(0)
  })

  it('a lost response is recovered end to end by accepting the same invitation again', async () => {
    const inv = await newInvite()
    // Simulate "response lost": redeem as V directly (V's node id and V's derived proof), discard the credential.
    const { deriveDomainSecret } = await import('../src/services/integrations/encryption')
    const proof = deriveDomainSecret(V.testDir, `redeem:${inv.id}`)
    const lost = await consume(inv.token, V.localNodeId, proof)
    expect(lost.status).toBe(200)
    // V never stored it. Accepting the same invitation again completes the connection.
    const res = await inject(V, 'POST', '/api/v1/trusted-homes/accept-invite', { cookie: V.adminCookie, payload: { invite: inv.compact } })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().data.connection_status).toBe('online')
    const remote = (await V.db.select().from(nodes)).find((n) => n.kind === 'remote')!
    const cred = decryptApiKey(remote.api_token_encrypted!, V.testDir)
    expect(cred).not.toBe(lost.json.data.relationship.credential)
    expect((await health(cred)).status).toBe(200)
    expect((await health(lost.json.data.relationship.credential)).status).toBe(401)
  })

  it('disconnecting on the viewer ends the relationship on the source', async () => {
    const remote = (await V.db.select().from(nodes)).find((n) => n.kind === 'remote')!
    const cred = decryptApiKey(remote.api_token_encrypted!, V.testDir)
    expect((await health(cred)).status).toBe(200)
    const del = await inject(V, 'DELETE', `/api/v1/nodes/${remote.id}`, { cookie: V.adminCookie })
    expect(del.statusCode).toBe(200)
    expect((await health(cred)).status).toBe(401)
    const [peer] = await S.db.select().from(nodes).where(eq(nodes.id, V.localNodeId))
    expect(peer.relationship_revoked_at).not.toBeNull()
  })
})

describe('audit trail', () => {
  it('records lifecycle events and never credentials, hashes, tokens, addresses or headers', async () => {
    const events = await S.db.select().from(trustedHomeAuditEvents)
    const actions = new Set(events.map((e) => e.action))
    for (const a of ['invite_created', 'invite_redeemed', 'invite_redemption_denied', 'invite_revoked', 'relationship_established', 'relationship_revoked', 'relationship_credential_rotated']) {
      expect(actions.has(a as never), a).toBe(true)
    }
    const dump = JSON.stringify(events)
    expect(dump).not.toMatch(/[0-9a-f]{64}/) // no tokens, credentials or SHA-256 hashes
    expect(dump).not.toMatch(/Bearer|Authorization|127\.0\.0\.1|example\.test/)
    for (const e of events) expect(e.reason_code ?? '').toMatch(/^[a-z_]+$/)
  })
})
