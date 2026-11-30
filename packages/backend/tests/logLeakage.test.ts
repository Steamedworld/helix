/**
 * Captured-log leakage qualification (Wave III phase 2).
 *
 * Wave II scanned HTTP responses and audit rows; log OUTPUT was only inspected by reading code.
 * This suite captures what both Homes actually log — Fastify request/response logs, the service
 * logger, and anything written through console/stdout/stderr — at the most verbose level while
 * the security-sensitive flows run with synthetic canary credentials, then asserts none of the
 * secrets appear. A non-vacuity check proves the captured output really contains the traffic.
 *
 * Canaries are synthetic; no real credentials are used. SIMULATED (one machine).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { Writable } from 'stream'
import { join } from 'path'
import { eq } from 'drizzle-orm'
import { createLocalLibrary } from './helpers/fixtures'
import { startHome, disposeHome, synth, scanHome, inject, http, type Home } from './helpers/twoHomes'
import { nodes, mediaItems } from '../src/db/schema'
import { decryptApiKey } from '../src/services/integrations/encryption'
import { setLogDestinationForTests, logger, redactUrl } from '../src/lib/logger'
import { rotateCredential } from '../src/services/federation/credentialLifecycle'
import { COOKIE_NAME } from '../src/middleware/auth'

const lines: string[] = []
const sink = () => new Writable({ write(chunk, _enc, cb) { lines.push(String(chunk)); cb() } })
const captured: string[] = [] // console / stdout / stderr
const restore: Array<() => void> = []

let S: Home, V: Home
let sLib: string, vSrc: string, solarisId: string
const secrets = new Map<string, string>() // label → value
const note = (label: string, v: string | undefined | null) => { if (v) secrets.set(label, v) }
const bearer = (c: string) => ({ Authorization: `Bearer ${c}` })
const admin = (h: Home, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  inject(h, method, url, { cookie: h.adminCookie, payload })

// Synthetic canaries (never real credentials).
const CANARY_BAD_BEARER = 'canarybadbearer' + 'a1'.repeat(24)
const CANARY_STREAM_TOKEN = 'CANARYSTREAMTOKEN.abcdefghijklmnopqrstuv'
const CANARY_VIEWER_HASH = '0123456789abcdef0123456789abcdef'
const CANARY_BODY_SECRET = 'canarybodysecret' + 'b2'.repeat(16)

beforeAll(async () => {
  for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    const orig = console[m]
    console[m] = (...a: unknown[]) => { captured.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')) }
    restore.push(() => { console[m] = orig })
  }
  for (const s of [process.stdout, process.stderr]) {
    const orig = s.write.bind(s)
    ;(s as unknown as { write: unknown }).write = (chunk: unknown, ...rest: unknown[]) => { captured.push(String(chunk)); return (orig as (...a: unknown[]) => boolean)(chunk, ...rest) }
    restore.push(() => { (s as unknown as { write: unknown }).write = orig })
  }
  setLogDestinationForTests(sink(), 'trace')

  S = await startHome('logS', 'Cabin', { stream: sink(), level: 'trace' })
  V = await startHome('logV', 'House V', { stream: sink(), level: 'trace' })
  synth(join(S.testDir, 'films', 'Solaris (1972)', 'Solaris (1972).mp4'), 3)
  sLib = await createLocalLibrary(S.db, S.localNodeId, 'Films', join(S.testDir, 'films'))
  await scanHome(S, sLib)
  solarisId = (await S.db.select({ id: mediaItems.id }).from(mediaItems).where(eq(mediaItems.title, 'Solaris')))[0].id
  note('admin session S', S.adminCookie.split('=').slice(1).join('='))
  note('admin session V', V.adminCookie.split('=').slice(1).join('='))
}, 90_000)

afterAll(async () => {
  setLogDestinationForTests(null)
  restore.forEach((r) => r())
  await Promise.all([disposeHome(S), disposeHome(V)])
})

describe('flows under capture', () => {
  it('invitation creation, verification and redemption', async () => {
    const inv = await admin(S, 'POST', '/api/v1/trusted-home-invites', { label: 'V' })
    const token = inv.json().data.invite.token as string
    note('invite token', token); note('compact invite', inv.json().data.compact)
    expect((await http(S, 'POST', '/api/v1/federation/invites/verify', bearer(token))).status).toBe(200)

    const acc = await admin(V, 'POST', '/api/v1/trusted-homes/accept-invite', { invite: inv.json().data.compact, syncNow: true })
    expect(acc.statusCode, acc.body).toBe(200)
    vSrc = acc.json().data.node_id
    const [n] = await V.db.select().from(nodes).where(eq(nodes.id, vSrc))
    note('relationship credential', decryptApiKey(n.api_token_encrypted!, V.testDir))
    await admin(S, 'PUT', `/api/v1/nodes/${V.localNodeId}/sharing/libraries/${sLib}`, { canPlay: true })
  })

  it('credential recovery (lost redemption response)', async () => {
    const inv = await admin(S, 'POST', '/api/v1/trusted-home-invites', { label: 'R' })
    const token = inv.json().data.invite.token as string
    note('recovery invite token', token)
    const nodeId = crypto.randomUUID()
    const proof = 'ab'.repeat(24)
    note('redemption proof', proof)
    const body = { connecting_home_node_id: nodeId, connecting_home_name: 'R', redemption_proof: proof }
    const a = await http(S, 'POST', '/api/v1/federation/invites/consume', bearer(token), body)
    const b = await http(S, 'POST', '/api/v1/federation/invites/consume', bearer(token), body)
    note('issued credential', a.json.data.relationship.credential)
    note('recovered credential', b.json.data.relationship.credential)
    // A third attempt after the credential was used is denied.
    await http(S, 'GET', '/api/v1/federation/health', bearer(b.json.data.relationship.credential))
    expect((await http(S, 'POST', '/api/v1/federation/invites/consume', bearer(token), body)).status).toBe(403)
  })

  it('credential rotation', async () => {
    expect(await rotateCredential(V.db, V.testDir, vSrc)).toEqual({ state: 'rotated' })
    const [n] = await V.db.select().from(nodes).where(eq(nodes.id, vSrc))
    note('rotated credential', decryptApiKey(n.api_token_encrypted!, V.testDir))
    const proposal = await http(S, 'POST', '/api/v1/federation/relationship/rotate', bearer(decryptApiKey(n.api_token_encrypted!, V.testDir)))
    note('proposed credential', proposal.json.data.credential)
  })

  it('federation authentication failures', async () => {
    note('bad bearer', CANARY_BAD_BEARER)
    for (const path of ['/catalog', '/health', '/capabilities']) {
      expect((await http(S, 'GET', `/api/v1/federation${path}`, bearer(CANARY_BAD_BEARER))).status).toBe(401)
    }
    expect((await http(S, 'GET', '/api/v1/federation/catalog')).status).toBe(401)
    expect((await http(S, 'POST', '/api/v1/federation/relationship/rotate', bearer(CANARY_BAD_BEARER))).status).toBe(401)
    expect((await http(S, 'POST', '/api/v1/federation/invites/consume', bearer(CANARY_BAD_BEARER), { connecting_home_node_id: crypto.randomUUID(), redemption_proof: CANARY_BODY_SECRET })).status).toBe(403)
    note('body secret', CANARY_BODY_SECRET)
    const [n] = await V.db.select().from(nodes).where(eq(nodes.id, vSrc))
    const good = decryptApiKey(n.api_token_encrypted!, V.testDir)
    expect((await http(S, 'GET', '/api/v1/federation/health', { ...bearer(good), 'x-caller-node-id': crypto.randomUUID() })).status).toBe(403)
  })

  it('progress synchronisation with a per-user identity hash', async () => {
    note('viewer identity hash', CANARY_VIEWER_HASH)
    await S.db.update(nodes).set({ allow_progress_receive: 1 }).where(eq(nodes.id, S.localNodeId))
    await S.db.update(nodes).set({ progress_sync_enabled: 1, allow_progress_push: 1, allow_progress_receive: 1, allow_progress_user_identity: 1 }).where(eq(nodes.id, V.localNodeId))
    const [n] = await V.db.select().from(nodes).where(eq(nodes.id, vSrc))
    const cred = decryptApiKey(n.api_token_encrypted!, V.testDir)
    const put = await http(S, 'PUT', `/api/v1/federation/media/${solarisId}/watch-progress`, { ...bearer(cred), 'x-caller-node-id': V.localNodeId }, {
      positionSeconds: 12, durationSeconds: 100, watched: false, updatedAt: new Date().toISOString(),
      viewerIdentity: { kind: 'user', version: 'v1', hash: CANARY_VIEWER_HASH },
    })
    expect(put.status, put.text).toBeLessThan(300)
    const get = await http(S, 'GET', `/api/v1/federation/media/${solarisId}/remote-progress`, {
      ...bearer(cred), 'x-caller-node-id': V.localNodeId,
      'x-viewer-identity-kind': 'user', 'x-viewer-identity-version': 'v1', 'x-viewer-identity-hash': CANARY_VIEWER_HASH,
    })
    expect(get.status).toBe(200)
  })

  it('playback failures, including a signed URL (token in the query string)', async () => {
    const [n] = await V.db.select().from(nodes).where(eq(nodes.id, vSrc))
    const cred = decryptApiKey(n.api_token_encrypted!, V.testDir)
    const intent = await http(S, 'POST', '/api/v1/federation/playback-intent', bearer(cred), { mediaItemId: solarisId })
    const url = intent.json.data.streamUrl as string
    const signed = new URL(url).searchParams.get('token')!
    note('signed stream token', signed)
    expect((await fetch(url, { headers: { range: 'bytes=0-9' } })).status).toBe(206)
    // Bad / tampered token and a revoked grant both fail.
    note('canary stream token', CANARY_STREAM_TOKEN)
    expect((await fetch(`${S.url}/api/v1/media-files/x/stream?token=${CANARY_STREAM_TOKEN}`)).status).toBe(401)
    await admin(S, 'DELETE', `/api/v1/nodes/${V.localNodeId}/sharing/libraries/${sLib}`)
    expect((await fetch(url, { headers: { range: 'bytes=0-9' } })).status).toBe(404)
    expect((await http(S, 'GET', `/api/v1/federation/media/${solarisId}/stream`, bearer(cred))).status).toBe(404)
  })

  it('relationship revocation, then a viewer sync that fails authentication', async () => {
    expect((await admin(S, 'POST', `/api/v1/nodes/${V.localNodeId}/revoke-relationship`)).statusCode).toBe(200)
    const sync = await admin(V, 'POST', `/api/v1/nodes/${vSrc}/sync`)
    expect(sync.statusCode).toBeGreaterThanOrEqual(400)
    // Disconnecting afterwards (source already ended it) also logs nothing sensitive.
    expect((await admin(V, 'DELETE', `/api/v1/nodes/${vSrc}`)).statusCode).toBe(200)
  })
})

describe('captured output', () => {
  const everything = () => [...lines, ...captured].join('\n')

  it('is not vacuous: it contains the traffic of the flows above', () => {
    const out = everything()
    expect(lines.length).toBeGreaterThan(50)
    expect(out).toContain('/api/v1/federation/catalog')
    expect(out).toContain('/api/v1/federation/invites/consume')
    expect(out).toMatch(/"statusCode":401/)
    expect(out).toContain('token=[redacted]') // signed-URL tokens are masked, not dropped
  })

  it('contains none of the canary or real secrets used by any flow', () => {
    const out = everything()
    expect(secrets.size).toBeGreaterThanOrEqual(15)
    for (const [label, value] of secrets) {
      expect(out.includes(value), `${label} leaked into captured logs`).toBe(false)
    }
  })

  it('contains no Authorization header values, bearer strings, cookies or identity hashes', () => {
    const out = everything()
    expect(out).not.toMatch(/Bearer\s+[A-Za-z0-9._-]{8,}/i)
    expect(out).not.toMatch(new RegExp(`${COOKIE_NAME}=[A-Za-z0-9%._-]{8,}`))
    expect(out).not.toContain(CANARY_VIEWER_HASH)
    expect(out).not.toMatch(/x-viewer-identity-hash/i)
    // No 64-hex credential-shaped value at all.
    expect(out).not.toMatch(/[0-9a-f]{64}/)
  })
})

describe('log safety nets', () => {
  it('redactUrl masks every secret-bearing query parameter and keeps the rest', () => {
    expect(redactUrl('/a/b/stream?token=SECRET&x=1')).toBe('/a/b/stream?token=[redacted]&x=1')
    expect(redactUrl('/p?since=2026-01-01&Token=S&sig=T&invite=I&api_key=K')).toBe('/p?since=2026-01-01&Token=[redacted]&sig=[redacted]&invite=[redacted]&api_key=[redacted]')
    expect(redactUrl('/plain')).toBe('/plain')
  })

  it('the service logger redacts credential-named fields even if a call site logs them by mistake', () => {
    const before = lines.length
    logger.warn({ token: 'SAFETYNET1', authorization: 'Bearer SAFETYNET2', nested: { credential: 'SAFETYNET3', secret: 'SAFETYNET4' }, viewerIdentityHash: 'SAFETYNET5' }, 'oops')
    const out = lines.slice(before).join('\n')
    expect(out).toContain('oops')
    expect(out).not.toMatch(/SAFETYNET/)
  })
})
