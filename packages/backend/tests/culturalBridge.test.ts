/**
 * Wave XI-A Cultural Bridge, Layer 1 (Helix self-contained): the Helix integration of the independent contract
 * implementation, driven through the Wave IX preview → approve → execute contract on a throwaway synthetic Home.
 * Covers staged import, preview-bound approval, atomic activation, retained generations, the ledger anchor kept
 * outside ordinary backups, older-backup restoration, anchor loss and divergence, interrupted writes, rollback,
 * skipped generations, revocation persistence, reinstatement acknowledgement, key rotation, expiry, the production
 * profile, admin-only visibility, Bridge-off equivalence, and the absence of network traffic or process spawning.
 * Only Helix-authored synthetic packages signed with disposable keys are used.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import { createTestApp, createUser, type TestApp, type TestDb } from './helpers/fixtures'
import { makeContext } from '../src/services/admin/context'
import { actionsIdle, approvePreview, createPreview, executeApproved, getActionRow } from '../src/services/admin/actions'
import '../src/services/admin/registry'
import type { AdminContext } from '../src/services/admin/types'
import {
  activeCulturalView, bridgeAvailability, bridgeStatus, executeImport, previewImport, reconcileAtStartup, stageImport, type BridgeCtx,
} from '../src/services/cultural/bridge'
import { bridgePaths, readBridge } from '../src/services/cultural/store'
import { resolveCulturalProfile } from '../src/services/cultural/profile'
import { REV, W, buildPackage, devKey, standardStream, trustRoot, writePackage, type DevKey } from './helpers/culturalFixtures'
import type { PackageFiles } from '../src/services/cultural/contract'

const DEV = { HELIX_CULTURAL_PROFILE: 'development-qualification' }
let app: TestApp, db: TestDb, dir: string, nodeId: string, adminCookie: string, memberCookie: string, admin = ''
let clock = new Date('2026-12-10T00:00:00.000Z')
let ctx: AdminContext
const S1 = { userId: '', contextRef: 'session-1' }
const k1: DevKey = devKey(), k2: DevKey = devKey()
const st = standardStream(k1, k2)
const inbox = () => bridgePaths(dir).inbox
const bctx = (over: Partial<BridgeCtx> = {}): BridgeCtx => ({ db, dataDir: dir, now: () => clock, ...over })

function place(name: string, files: PackageFiles): string { const p = join(inbox(), name); rmSync(p, { recursive: true, force: true }); writePackage(p, files); return name }
function placeJson(name: string, v: unknown): string { mkdirSync(inbox(), { recursive: true }); writeFileSync(join(inbox(), name), JSON.stringify(v)); return name }

async function run(actionId: string, target: unknown): Promise<{ ok: boolean; code?: string; status?: string; result?: unknown }> {
  const p = await createPreview(ctx, { userId: admin }, actionId, target)
  if (!p.ok) return { ok: false, code: p.reason ?? p.code }
  const a = approvePreview(ctx, S1, p.previewId, p.confirmPhrase ?? undefined)
  if (!a.ok) return { ok: false, code: a.code }
  const e = await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token)
  if (!e.ok) return { ok: false, code: e.code }
  await actionsIdle()
  const row = getActionRow(db, p.previewId)!
  return { ok: row.status === 'succeeded', status: row.status, code: row.errorCode ?? undefined, result: row.outcome }
}
const imp = (name: string, files: PackageFiles) => run('cultural.import_package', { entry: place(name, files) })

function resetBridge(): void {
  db.run(sql`DELETE FROM cultural_bridge`); db.run(sql`DELETE FROM cultural_generations`); db.run(sql`DELETE FROM cultural_import_events`)
  rmSync(join(dir, 'cultural-bridge'), { recursive: true, force: true }); rmSync(join(dir, 'cultural-anchor'), { recursive: true, force: true })
}
async function setUp(): Promise<void> {
  expect((await run('cultural.set_enabled', { enabled: true })).ok).toBe(true)
  expect((await run('cultural.pin_trust_root', { entry: placeJson('trust-root.json', trustRoot([{ k: k1 }])) })).ok).toBe(true)
}
const status = () => bridgeStatus(bctx())

beforeAll(async () => {
  Object.assign(process.env, DEV)
  const h = await createTestApp('cultural')
  app = h.app; db = h.db; dir = h.testDir; nodeId = h.localNodeId; adminCookie = h.adminCookie
  admin = db.get<{ id: string }>(sql`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)!.id
  S1.userId = admin
  memberCookie = (await createUser(db, app, 'cultural-member')).cookie
})
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); delete process.env.HELIX_CULTURAL_PROFILE })
beforeEach(async () => {
  await actionsIdle()
  Object.assign(process.env, DEV)
  clock = new Date('2026-12-10T00:00:00.000Z')
  ctx = makeContext(db, dir, nodeId, { now: () => clock, busy: () => false })
  resetBridge()
})

describe('off by default and admin-only', () => {
  it('a fresh Home has the bridge off, nothing pinned, and reports DISABLED without fabricated values', () => {
    const s = status()
    expect(s).toMatchObject({ enabled: false, trustRoot: null, activeGeneration: null, verification: 'none', lastSuccessfulImport: null })
    expect(s.availability.status).toBe('DISABLED')
    expect(activeCulturalView(bctx()).view).toBeNull()
  })
  it('the status and inbox endpoints are administrator-only', async () => {
    for (const url of ['/api/v1/admin/cultural/status', '/api/v1/admin/cultural/inbox']) {
      expect((await app.inject({ method: 'GET', url, headers: { cookie: memberCookie } })).statusCode).toBe(403)
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401)
      expect((await app.inject({ method: 'GET', url, headers: { cookie: adminCookie } })).statusCode).toBe(200)
    }
  })
  it('importing or pinning while the bridge is off is refused', async () => {
    expect((await run('cultural.pin_trust_root', { entry: placeJson('trust-root.json', trustRoot([{ k: k1 }])) })).code).toBe('bridge_disabled')
    expect((await imp('g1', st.g1.files)).code).toBe('bridge_disabled')
  })
  it('a member cannot preview any cultural action', async () => {
    const m = db.get<{ id: string }>(sql`SELECT id FROM users WHERE username = 'cultural-member'`)!.id
    expect(await createPreview(ctx, { userId: m }, 'cultural.set_enabled', { enabled: true })).toMatchObject({ ok: false, code: 'not_admin' })
  })
})

describe('import through the Wave IX approval contract', () => {
  it('pins a development root, imports a signed generation, retains it and advances the anchor', async () => {
    await setUp()
    const r = await imp('g1', st.g1.files)
    expect(r).toMatchObject({ ok: true })
    const s = status()
    expect(s).toMatchObject({ enabled: true, activeGeneration: 1, highestSeenGeneration: 1, verification: 'verified' })
    expect(s.availability.status).toBe('AVAILABLE')
    expect(s.retainedGenerations).toEqual([expect.objectContaining({ generation: 1, intact: true, manifestSha256: st.g1.manifestSha256 })])
    expect(s.trustRoot!.keys[0].fingerprint).toBe(k1.fingerprint)
    expect(existsSync(bridgePaths(dir).anchor)).toBe(true)
    const v = activeCulturalView(bctx()).view!
    expect(v.records.works.some((w) => w.id === W.lantern)).toBe(true)
    // the HTTP status carries no filesystem paths
    const body = (await app.inject({ method: 'GET', url: '/api/v1/admin/cultural/status', headers: { cookie: adminCookie } })).body
    expect(body).not.toContain(dir)
  })
  it('a second pin is refused: changing trust needs the explicit rotation path', async () => {
    await setUp()
    expect((await run('cultural.pin_trust_root', { entry: placeJson('other.json', trustRoot([{ k: k2 }])) })).code).toBe('already_pinned')
  })
  it('the approval binds the exact bytes previewed: replacing the inbox package after approval makes it stale', async () => {
    await setUp()
    const name = place('pkg', st.g1.files)
    const p = await createPreview(ctx, { userId: admin }, 'cultural.import_package', { entry: name })
    if (!p.ok) throw new Error(p.code)
    const a = approvePreview(ctx, S1, p.previewId)
    if (!a.ok) throw new Error(a.code)
    place('pkg', buildPackage({ key: k1, generation: 1, publishedAt: '2026-12-01T00:00:01Z' }).files)
    const e = await executeApproved(ctx, S1, p.previewId, a.approvalId, a.token)
    await actionsIdle()
    expect(e.ok ? getActionRow(db, p.previewId)!.status : e.code).not.toBe('succeeded')
    expect(status().activeGeneration).toBeNull()
  })
  it('executeImport refuses a fingerprint that was never staged or no longer matches', async () => {
    await setUp()
    place('pkg', st.g1.files)
    expect(executeImport(bctx(), 'pkg', 'f'.repeat(64), null)).toMatchObject({ ok: false })
  })
  it('refused packages are recorded as failures and change nothing', async () => {
    await setUp()
    const tampered = new Map(st.g1.files); const b = Uint8Array.from(tampered.get('objects/works.jsonl')!); b[5] ^= 1; tampered.set('objects/works.jsonl', b)
    expect((await imp('bad', tampered)).code).toBe('CHECKSUM_MISMATCH')
    expect((await imp('replay', st.g1.files)).ok).toBe(true)
    expect((await imp('replay2', st.g1.files)).code).toBe('REPLAY')
    const s = status()
    expect(s.activeGeneration).toBe(1)
    expect(s.recentFailures.map((f) => f.code)).toEqual(expect.arrayContaining(['CHECKSUM_MISMATCH', 'REPLAY']))
  })
  it('archives (.tar) are accepted from the inbox the same way as directories', async () => {
    await setUp()
    const { tarOf } = await import('./helpers/culturalFixtures')
    mkdirSync(inbox(), { recursive: true }); writeFileSync(join(inbox(), 'g1.tar'), tarOf(st.g1.files))
    expect((await run('cultural.import_package', { entry: 'g1.tar' })).ok).toBe(true)
  })
})

describe('revocation persistence, acknowledgement, rollback and skipped generations', () => {
  it('a SUPPRESSION reinstatement stays withheld until acknowledged; rollback never resurrects revoked content', async () => {
    await setUp()
    for (const [n, g] of [['g1', st.g1], ['g2', st.g2], ['g3', st.g3], ['g4', st.g4]] as const) expect((await imp(n, g.files)).ok).toBe(true)
    let s = status()
    expect(s.revocations.awaitingAcknowledgement.map((x) => x.reinstatementId)).toEqual([REV.reinstate])
    expect(activeCulturalView(bctx()).view!.records.works.some((w) => w.id === W.lanternRemake)).toBe(false)
    expect((await run('cultural.acknowledge_reinstatement', { reinstatementId: REV.reinstate })).ok).toBe(true)
    expect(activeCulturalView(bctx()).view!.records.works.some((w) => w.id === W.lanternRemake)).toBe(true)
    expect((await run('cultural.rollback', { generation: 1 })).ok).toBe(true)
    s = status()
    expect(s).toMatchObject({ activeGeneration: 1, highestSeenGeneration: 4 })
    const v = activeCulturalView(bctx()).view!
    expect(v.records.works.find((w) => w.id === W.lantern)!.summary).toBeUndefined() // RIGHTS PURGE_FIELD survives rollback
    expect(v.records.works.some((w) => w.id === W.lanternRemake)).toBe(true) // the remake was reinstated and acknowledged
    expect((await imp('g2-again', st.g2.files)).code).toBe('DOWNGRADE')
  })
  it('skipping generations applies the cumulative ledger at once', async () => {
    await setUp()
    expect((await imp('g1', st.g1.files)).ok).toBe(true)
    expect((await imp('g4', st.g4.files)).ok).toBe(true)
    const v = activeCulturalView(bctx()).view!
    expect(v.records.works.find((w) => w.id === W.lantern)!.summary).toBeUndefined()
    expect(v.withheldAwaitingAck.some((x) => x.id === W.lanternRemake)).toBe(true)
  })
  it('rollback to a generation whose retained files are missing is refused', async () => {
    await setUp()
    await imp('g1', st.g1.files); await imp('g2', st.g2.files)
    const gens = bridgePaths(dir).generations
    for (const d of readdirSync(gens)) if (d.startsWith('g1-')) rmSync(join(gens, d), { recursive: true, force: true })
    expect((await run('cultural.rollback', { generation: 1 })).ok).toBe(false)
    expect(status().retainedGenerations.find((g) => g.generation === 1)!.intact).toBe(false)
  })
})

describe('recovery anchor: backups, loss, divergence and interrupted writes', () => {
  const snapshot = () => ({
    bridge: db.all<Record<string, unknown>>(sql`SELECT * FROM cultural_bridge`), gens: db.all<Record<string, unknown>>(sql`SELECT * FROM cultural_generations`),
  })
  const restore = (s: ReturnType<typeof snapshot>) => {
    db.run(sql`DELETE FROM cultural_bridge`); db.run(sql`DELETE FROM cultural_generations`)
    for (const r of s.bridge) db.run(sql`INSERT INTO cultural_bridge (id, enabled, trust_root_json, trust_pinned_at, trust_pinned_by, state_json, rotation_proposal_json, updated_at) VALUES (${r.id}, ${r.enabled}, ${r.trust_root_json}, ${r.trust_pinned_at}, ${r.trust_pinned_by}, ${r.state_json}, ${r.rotation_proposal_json}, ${r.updated_at})`)
    for (const r of s.gens) db.run(sql`INSERT INTO cultural_generations (generation, manifest_sha256, package_id, key_id, published_at, expires_at, file_digests_json, record_counts_json, imported_at, imported_by) VALUES (${r.generation}, ${r.manifest_sha256}, ${r.package_id}, ${r.key_id}, ${r.published_at}, ${r.expires_at}, ${r.file_digests_json}, ${r.record_counts_json}, ${r.imported_at}, ${r.imported_by})`)
  }
  it('restoring an older Home withholds culture (RECONCILIATION_REQUIRED) while Helix keeps working; a newer import reconciles without resurrection', async () => {
    await setUp()
    await imp('g1', st.g1.files); await imp('g2', st.g2.files)
    const older = snapshot()
    await imp('g3', st.g3.files)
    restore(older) // the Home database is restored from a backup taken at generation 2; the anchor is outside backups
    const a = bridgeAvailability(bctx())
    expect(a.status).toBe('RECONCILIATION_REQUIRED')
    expect(a.hostUnaffected).toBe(true)
    expect(activeCulturalView(bctx()).view).toBeNull()
    expect(reconcileAtStartup(bctx()).anchorAdvanced).toBe(false)
    expect((await app.inject({ method: 'GET', url: '/api/v1/libraries', headers: { cookie: adminCookie } })).statusCode).toBe(200)
    expect((await imp('g4', st.g4.files)).ok).toBe(true)
    expect(bridgeAvailability(bctx()).status).toBe('AVAILABLE')
    const v = activeCulturalView(bctx()).view!
    expect(v.records.works.find((w) => w.id === W.lantern)!.summary).toBeUndefined()
    expect(v.records.works.some((w) => w.id === W.lanternRemake)).toBe(false)
  })
  it('anchor loss withholds culture; start-up never recreates it; the next verified import re-establishes it', async () => {
    await setUp()
    await imp('g1', st.g1.files)
    rmSync(bridgePaths(dir).anchor)
    expect(bridgeAvailability(bctx()).status).toBe('RECONCILIATION_REQUIRED')
    reconcileAtStartup(bctx())
    expect(existsSync(bridgePaths(dir).anchor)).toBe(false)
    expect((await imp('g2', st.g2.files)).ok).toBe(true)
    expect(bridgeAvailability(bctx()).status).toBe('AVAILABLE')
  })
  it('an unreadable anchor withholds culture and is set aside, not trusted', async () => {
    await setUp()
    await imp('g1', st.g1.files)
    writeFileSync(bridgePaths(dir).anchor, '{not json')
    expect(bridgeAvailability(bctx()).status).toBe('RECONCILIATION_REQUIRED')
    expect((await imp('g2', st.g2.files)).ok).toBe(true)
    expect(bridgeAvailability(bctx()).status).toBe('AVAILABLE')
    expect(readdirSync(join(dir, 'cultural-anchor')).some((n) => n.includes('.unreadable-'))).toBe(true)
  })
  it('a ledger that diverges from the anchor (edited database) withholds culture', async () => {
    await setUp()
    await imp('g1', st.g1.files); await imp('g3', st.g3.files)
    const row = db.get<{ state_json: string }>(sql`SELECT state_json FROM cultural_bridge`)!
    const s = JSON.parse(row.state_json); delete s.ledger.revocations[REV.dropSummary]
    db.run(sql`UPDATE cultural_bridge SET state_json = ${JSON.stringify(s)}`)
    expect(bridgeAvailability(bctx()).status).toBe('RECONCILIATION_REQUIRED')
  })
  it('an interruption after the generation files are written leaves state and anchor untouched; a retry succeeds', async () => {
    await setUp()
    await imp('g1', st.g1.files)
    const anchorBefore = readFileSync(bridgePaths(dir).anchor, 'utf8')
    const c = bctx({ fault: (p) => { if (p === 'after_generation_files') throw new Error('power cut') } })
    place('g2', st.g2.files)
    const p = previewImport(c, 'g2', null)
    if ('refuse' in p) throw new Error(p.refuse.code)
    stageImport(c, readFilesOf('g2'), p.fingerprint)
    expect(() => executeImport(c, 'g2', p.fingerprint, null)).toThrow(/power cut/)
    expect(status().activeGeneration).toBe(1)
    expect(readFileSync(bridgePaths(dir).anchor, 'utf8')).toBe(anchorBefore)
    expect(bridgeAvailability(bctx()).status).toBe('AVAILABLE')
    expect(executeImport(bctx(), 'g2', p.fingerprint, null)).toMatchObject({ ok: true, generation: 2 })
  })
  it('an interruption after the state commit (anchor not yet advanced) is reconciled at start-up', async () => {
    await setUp()
    await imp('g1', st.g1.files)
    const c = bctx({ fault: (p) => { if (p === 'after_state_commit') throw new Error('power cut') } })
    place('g2', st.g2.files)
    const p = previewImport(c, 'g2', null)
    if ('refuse' in p) throw new Error(p.refuse.code)
    stageImport(c, readFilesOf('g2'), p.fingerprint)
    expect(() => executeImport(c, 'g2', p.fingerprint, null)).toThrow(/power cut/)
    expect(status().activeGeneration).toBe(2)
    expect(reconcileAtStartup(bctx()).anchorAdvanced).toBe(true)
    expect(bridgeAvailability(bctx()).status).toBe('AVAILABLE')
  })
  it('the anchor is declared outside ordinary backups and the state is authoritative', async () => {
    const { DATA_CLASSES } = await import('../src/services/admin/dataClasses')
    expect(DATA_CLASSES.find((d) => d.id === 'cultural.anchor')).toMatchObject({ kind: 'authoritative', backup: 'outside_backup' })
    expect(DATA_CLASSES.find((d) => d.id === 'cultural.state')).toMatchObject({ kind: 'authoritative', backup: 'include' })
    expect(DATA_CLASSES.find((d) => d.id === 'cultural.packages')).toMatchObject({ kind: 'derived', backup: 'exclude' })
  })
})

function readFilesOf(name: string): PackageFiles {
  const root = join(inbox(), name); const out: PackageFiles = new Map()
  const walk = (rel: string) => { for (const e of readdirSync(join(root, rel), { withFileTypes: true })) { const r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) walk(r); else out.set(r, new Uint8Array(readFileSync(join(root, r)))) } }
  walk(''); return out
}

describe('key rotation, expiry and profiles', () => {
  it('a rotation is only a proposal until an administrator types the matching fingerprint', async () => {
    await setUp()
    for (const [n, g] of [['g1', st.g1], ['g2', st.g2], ['g3', st.g3], ['g4', st.g4]] as const) await imp(n, g.files)
    expect((await imp('g5', st.g5.files)).code).toBe('ROTATION_PROPOSED')
    expect(status().rotationProposal).toMatchObject({ toFingerprint: k2.fingerprint, generation: 5 })
    expect((await run('cultural.approve_key_rotation', { fingerprint: 'sha256:' + '0'.repeat(64) })).ok).toBe(false)
    expect(status().trustRoot!.keys).toHaveLength(1)
    expect((await run('cultural.approve_key_rotation', { fingerprint: k2.fingerprint })).ok).toBe(true)
    expect(status().trustRoot!.keys.map((k) => k.fingerprint)).toEqual(expect.arrayContaining([k1.fingerprint, k2.fingerprint]))
    expect((await imp('g5b', st.g5.files)).ok).toBe(true)
    expect(status().activeGeneration).toBe(5)
  })
  it('active content past its expiry is withheld as EXPIRED; expired packages are refused', async () => {
    await setUp()
    expect((await imp('g1', buildPackage({ key: k1, generation: 1, expiresAt: '2026-12-20T00:00:00Z' }).files)).ok).toBe(true)
    clock = new Date('2026-12-21T00:00:00Z')
    expect(status().availability.status).toBe('EXPIRED')
    expect(status().expiration).toMatchObject({ expired: true })
    expect(activeCulturalView(bctx()).view).toBeNull()
    expect((await imp('g2', buildPackage({ key: k1, generation: 2, previousSha: 'a'.repeat(64), expiresAt: '2026-12-20T12:00:00Z' }).files)).code).toBe('EXPIRED')
  })
  it('without the explicit qualification profile, and always under NODE_ENV=production, development trust is refused', async () => {
    expect(resolveCulturalProfile({ HELIX_CULTURAL_PROFILE: 'development-qualification', NODE_ENV: 'production' }).environment).toBe('production')
    expect(resolveCulturalProfile({}).environment).toBe('production')
    expect(resolveCulturalProfile({ HELIX_CULTURAL_PROFILE: 'development' }).environment).toBe('production')
    delete process.env.HELIX_CULTURAL_PROFILE
    expect((await run('cultural.set_enabled', { enabled: true })).ok).toBe(true)
    expect((await run('cultural.pin_trust_root', { entry: placeJson('trust-root.json', trustRoot([{ k: k1 }])) })).code).toBe('TRUST_ROOT_INVALID')
    expect((await run('cultural.pin_trust_root', { entry: placeJson('prod.json', trustRoot([{ k: k1 }], { environment: 'production' })) })).code).toBe('PRODUCTION_NOT_ADMITTED')
    expect(status().profile.productionPackagesAdmitted).toBe(false)
  })
  it('a Home pinned under the qualification profile withholds development content once started in production mode', async () => {
    await setUp()
    await imp('g1', st.g1.files)
    delete process.env.HELIX_CULTURAL_PROFILE
    expect(activeCulturalView(bctx()).view).toBeNull()
    expect(status().availability).toMatchObject({ status: 'PROFILE_REFUSED', reason: expect.stringMatching(/production profile/) })
    expect((await imp('g2', st.g2.files)).ok).toBe(false)
  })
})

describe('isolation from the network, processes and ordinary Helix', () => {
  it('a full import performs no network traffic and spawns no process', async () => {
    const net = (await import('net')).default, http = (await import('http')).default, https = (await import('https')).default, dns = (await import('dns')).default, cp = (await import('child_process')).default
    const spies = [
      vi.spyOn(net, 'connect'), vi.spyOn(net, 'createConnection'), vi.spyOn(http, 'request'), vi.spyOn(http, 'get'), vi.spyOn(https, 'request'), vi.spyOn(https, 'get'),
      vi.spyOn(dns, 'lookup'), vi.spyOn(dns, 'resolve'), vi.spyOn(cp, 'spawn'), vi.spyOn(cp, 'exec'), vi.spyOn(cp, 'execFile'), vi.spyOn(cp, 'fork'), vi.spyOn(cp, 'spawnSync'), vi.spyOn(cp, 'execSync'), vi.spyOn(cp, 'execFileSync'),
    ]
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    try {
      await setUp()
      for (const [n, g] of [['g1', st.g1], ['g2', st.g2], ['g3', st.g3], ['g4', st.g4]] as const) expect((await imp(n, g.files)).ok).toBe(true)
      await run('cultural.acknowledge_reinstatement', { reinstatementId: REV.reinstate })
      await run('cultural.rollback', { generation: 2 })
      status(); activeCulturalView(bctx()); reconcileAtStartup(bctx())
      for (const s of [...spies, fetchSpy]) expect(s).not.toHaveBeenCalled()
    } finally { for (const s of [...spies, fetchSpy]) s.mockRestore() }
  })
  it('statically, the cultural code imports no network, process, worker or dynamic-code module', () => {
    const root = join(__dirname, '../src')
    const files = [...readdirSync(join(root, 'services/cultural'), { recursive: true }) as string[]].filter((f) => f.endsWith('.ts')).map((f) => join(root, 'services/cultural', f))
      .concat([join(root, 'services/admin/actionsCultural.ts'), join(root, 'routes/adminCultural.ts')])
    const allowed = /^(\.{1,2}\/|crypto$|fs$|path$|drizzle-orm$|fastify$)/
    for (const f of files) {
      const src = readFileSync(f, 'utf8')
      for (const m of src.matchAll(/(?:from|require\(|import\()\s*'([^']+)'/g)) expect(m[1], `${f} imports ${m[1]}`).toMatch(allowed)
      expect(src, f).not.toMatch(/\beval\(|new Function\(|\bfetch\(|child_process|worker_threads|\bvm\b'/)
    }
  })
  it('URLs inside a package are never fetched (provenance urls are https://example.invalid)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    try { await setUp(); await imp('g1', st.g1.files); expect(fetchSpy).not.toHaveBeenCalled() } finally { fetchSpy.mockRestore() }
  })
  it('Bridge-off equivalence: ordinary member and admin API responses are identical before, during and after cultural activity', async () => {
    const urls = ['/api/v1/libraries', '/api/v1/admin/summary', '/api/v1/me']
    const grab = async () => Promise.all(urls.map(async (url) => {
      const r = await app.inject({ method: 'GET', url, headers: { cookie: url.includes('admin') ? adminCookie : memberCookie } })
      return `${r.statusCode}:${r.body.replace(/"(generatedAt|asOf|now|checkedAt|serverTime)":"[^"]*"/g, '"$1":"-"')}`
    }))
    const before = await grab()
    await setUp(); await imp('g1', st.g1.files)
    const during = await grab()
    await run('cultural.set_enabled', { enabled: false })
    const after = await grab()
    expect(during).toEqual(before)
    expect(after).toEqual(before)
  })
  it('turning the bridge off withholds culture but keeps trust, ledger and generations', async () => {
    await setUp(); await imp('g1', st.g1.files); await imp('g3', st.g3.files)
    await run('cultural.set_enabled', { enabled: false })
    const s = status()
    expect(s.availability.status).toBe('DISABLED')
    expect(activeCulturalView(bctx()).view).toBeNull()
    expect(s.revocations.total).toBeGreaterThan(0)
    expect(readBridge(db).trustRoot).not.toBeNull()
  })
})

