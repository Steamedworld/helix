/**
 * Wave IX generic prerequisites: extensible-but-sealed probe/rule/action registration, registry-validated action types,
 * authoritative/derived data classes, class-specific retention, named job classes, one closed outbound policy.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { readdirSync, readFileSync, rmSync } from 'fs'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import { createTestApp, type TestApp, type TestDb } from './helpers/fixtures'
import { PROBES, RULES, administrationSealed, registerProbe, registerRule, sealAdministration, unsealAdministrationForTest, validateAdministration, validateRegistry } from '../src/services/admin/registry'
import { ACTION_ID_PATTERN, actionRegistrySealed, listActions, registerAction, unsealActionRegistryForTest, type ActionDef } from '../src/services/admin/actions'
import { DATA_CLASSES, dataClassesOfKind, getDataClass, validateDataClasses, type DataClass } from '../src/services/admin/dataClasses'
import { JOB_CLASSES, getJobClass } from '../src/services/admin/jobClasses'
import { probeJobClass } from '../src/services/admin/probeKit'
import { RETENTION_EXEMPT, RETENTION_POLICIES, retentionPolicyIds } from '../src/services/admin/retentionPolicies'
import { applyRetention } from '../src/services/admin/retention'
import { OUTBOUND_PURPOSES, OutboundDenied, checkOutbound, outboundAllowed } from '../src/services/admin/outbound'
import type { Rule } from '../src/services/admin/types'

let app: TestApp, db: TestDb, dir: string
beforeAll(async () => { const h = await createTestApp('adminregistry'); app = h.app; db = h.db; dir = h.testDir })
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })
beforeEach(() => { for (const t of ['admin_findings', 'admin_samples', 'admin_trends', 'admin_actions', 'admin_job_runs', 'admin_digests', 'admin_backups', 'admin_backup_destinations']) db.run(sql.raw(`DELETE FROM ${t}`)) })

const probe = { id: 'extra', heavy: false, run: () => ({ probe: 'extra', status: 'ok' as const, observedAt: new Date(0).toISOString(), facts: {} }) }
const rule: Rule = { id: 'extra.rule', version: 1, title: 'Extra', area: 'jobs', probes: ['extra'], evaluate: () => [] }
const action = (over: Partial<ActionDef> = {}): ActionDef => ({
  id: 'extra.act', version: 1, title: 'Extra', class: 'maintenance', schedulable: false, jobClass: 'maintenance.cache',
  parseTarget: () => ({ ok: true, targetId: 't', target: {} }),
  preview: () => ({ effects: [], sideEffects: [], resourceCost: '', recovery: [], irreversible: false, fingerprint: 'f', affected: [], affectedCount: 0 }),
  run: async () => ({}), verify: async () => ({ ok: true, detail: {} }), ...over,
})

describe('probe and rule registration', () => {
  it('the shipped registry is consistent and sealed once the server has started', () => {
    expect(validateAdministration()).toEqual([])
    expect(administrationSealed()).toBe(true)
    expect(actionRegistrySealed()).toBe(true)
  })
  it('nothing registers at run time once sealed', () => {
    expect(() => registerProbe({ ...probe })).toThrow(/sealed/)
    expect(() => registerRule({ ...rule })).toThrow(/sealed/)
    expect(() => registerAction(action())).toThrow(/sealed/)
  })
  it('extension modules can register before the seal, and each registration is validated', () => {
    unsealAdministrationForTest()
    try {
      expect(() => registerProbe({ ...probe, id: 'Bad Id' })).toThrow(/bad probe id/)
      expect(() => registerProbe({ ...probe, id: 'jobs' })).toThrow(/duplicate/)
      expect(() => registerRule({ ...rule, id: 'nodot' })).toThrow(/bad rule id/)
      expect(() => registerRule({ ...rule, version: 0 })).toThrow(/bad version/)
      expect(() => registerRule({ ...rule, id: 'jobs.failed' })).toThrow(/duplicate/)
      expect(() => registerRule({ ...rule, probes: 'x' as never })).toThrow(/malformed/)
      registerRule(rule)                       // a rule may come before its probe …
      expect(() => sealAdministration()).toThrow(/needs unknown probe extra/)   // … but the seal refuses an unresolved one, and stays open
      expect(administrationSealed()).toBe(false)
      registerProbe(probe)
      expect(validateRegistry()).toEqual([])
      sealAdministration()
      expect(administrationSealed()).toBe(true)
    } finally {
      PROBES.splice(PROBES.findIndex((p) => p.id === 'extra'), 1)
      RULES.splice(RULES.findIndex((r) => r.id === 'extra.rule'), 1)
      expect(validateAdministration()).toEqual([])
      sealAdministration()
    }
  })
  it('the unseal hook refuses to work outside the test environment', () => {
    const prev = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    try { expect(() => unsealAdministrationForTest()).toThrow(/test only/); expect(() => unsealActionRegistryForTest()).toThrow(/test only/) } finally { process.env.NODE_ENV = prev }
  })
})

describe('registry-validated action types', () => {
  it('rejects malformed, unclassed and inconsistent action definitions', () => {
    unsealActionRegistryForTest()
    try {
      expect(() => registerAction(action({ id: 'Bad Id' }))).toThrow(/bad action id/)
      expect(() => registerAction(action({ id: 'nodots' }))).toThrow(/bad action id/)
      expect(() => registerAction(action({ version: 0 }))).toThrow(/bad action version/)
      expect(() => registerAction(action({ jobClass: 'nope' as never }))).toThrow(/unknown job class/)
      expect(() => registerAction(action({ touches: ['no.such'] }))).toThrow(/unknown data class/)
      expect(() => registerAction(action({ class: 'read_only', touches: ['home.database'] }))).toThrow(/read-only/)
      expect(() => registerAction(action({ id: 'db.wal_checkpoint' }))).toThrow(/duplicate/)
      expect(() => registerAction(action({ class: 'destructive', schedulable: true, confirmPhrase: 'X' }))).toThrow(/unschedulable/)
    } finally { sealAdministration() }
  })
  it('every registered action has a known job class, a valid id and only declared data classes', () => {
    for (const a of listActions()) {
      expect(ACTION_ID_PATTERN.test(a.id)).toBe(true)
      expect(getJobClass(a.jobClass)).toBeTruthy()
      for (const c of a.touches) expect(getDataClass(c)).toBeTruthy()
    }
  })
  it('a preview for an action type that is not in the registry is refused and nothing is written', async () => {
    const { createPreview } = await import('../src/services/admin/actions')
    const { makeContext } = await import('../src/services/admin/context')
    const admin = db.get<{ id: string }>(sql`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)!.id
    const r = await createPreview(makeContext(db, dir, 'n'), { userId: admin }, 'made.up', {})
    expect(r.ok).toBe(false)
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_actions`)!.n).toBe(0)
  })
})

describe('data classes: authoritative versus derived', () => {
  it('the shipped table is valid and every retention policy it names exists', () => {
    expect(validateDataClasses(DATA_CLASSES, retentionPolicyIds())).toEqual([])
    for (const p of RETENTION_POLICIES) expect(getDataClass(p.dataClass)).toBeTruthy()
  })
  it('authoritative data is always protected; derived data says how it comes back; media is never copied', () => {
    for (const c of dataClassesOfKind('authoritative')) expect(c.backup).not.toBe('exclude')
    for (const c of dataClassesOfKind('derived')) expect(c.rebuild).toBeTruthy()
    for (const c of dataClassesOfKind('external')) expect(c.backup).toBe('exclude')
    // secrets only ever travel inside an encrypted archive
    expect(getDataClass('home.encryption_key')).toMatchObject({ kind: 'authoritative', backup: 'encrypted_only' })
    // caches are derived and excluded; the catalogue is authoritative
    expect(getDataClass('cache.conversion')).toMatchObject({ kind: 'derived', backup: 'exclude' })
    expect(getDataClass('home.database')).toMatchObject({ kind: 'authoritative', backup: 'include' })
    expect(getDataClass('media.files')).toMatchObject({ kind: 'external', backup: 'exclude' })
  })
  it('the validator catches violations', () => {
    const bad: DataClass[] = [
      { id: 'a', kind: 'authoritative', title: '', location: 'database', backup: 'exclude', rebuild: null, retentionPolicy: null },
      { id: 'b', kind: 'derived', title: '', location: 'database', backup: 'include', rebuild: null, retentionPolicy: null },
      { id: 'c', kind: 'external', title: '', location: 'media_roots', backup: 'include', rebuild: null, retentionPolicy: null },
      { id: 'a', kind: 'derived', title: '', location: 'database', backup: 'include', rebuild: 'x', retentionPolicy: 'nope' },
    ]
    const p = validateDataClasses(bad, new Set(['admin.findings']))
    expect(p.join('|')).toMatch(/authoritative data must be backed up/)
    expect(p.join('|')).toMatch(/derived data must say how/)
    expect(p.join('|')).toMatch(/never copied/)
    expect(p.join('|')).toMatch(/duplicate data class a/)
    expect(p.join('|')).toMatch(/unknown retention policy nope/)
  })
})

describe('class-specific retention', () => {
  it('every administration table has a policy or a stated reason for none', () => {
    const tables = db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'admin\\_%' ESCAPE '\\'`).map((r) => r.name).sort()
    const covered = RETENTION_POLICIES.flatMap((p) => p.tables)
    const exempt = Object.keys(RETENTION_EXEMPT)
    expect(covered.filter((t) => exempt.includes(t))).toEqual([])
    expect([...covered, ...exempt].sort()).toEqual(tables)
  })
  it('policies carry the approved periods and a protection statement', () => {
    const by = Object.fromEntries(RETENTION_POLICIES.map((p) => [p.id, p]))
    const r = { resolvedFindingsDays: 180, actionLedgerDays: 365, diagnosticSamplesDays: 30, trendDays: 180 }
    expect(by['admin.findings'].days(r)).toBe(180)
    expect(by['admin.actions'].days(r)).toBe(365)
    expect(by['admin.samples'].days(r)).toBe(30)
    expect(by['admin.trends'].days(r)).toBe(180)
    expect(by['admin.backup_records'].days(r)).toBeNull()
    for (const p of RETENTION_POLICIES) expect(p.protects.length).toBeGreaterThan(10)
  })
  it('each class ages out on its own clock, and backup records are never pruned', () => {
    const now = new Date('2027-06-01T00:00:00.000Z')
    const ago = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString()
    const base = ago(5000)
    db.run(sql`INSERT INTO admin_backup_destinations (id, label, kind, path, marker_id, device_id, registered_by, registered_at) VALUES ('d1', 'x', 'local_dir', '/x', 'm', '1', 'u', ${base})`)
    db.run(sql`INSERT INTO admin_backups (id, destination_id, name, created_at, size_bytes, manifest_sha256) VALUES ('b1', 'd1', 'n1', ${base}, 10, 'abc')`)
    for (const [id, st, days] of [['a200', 'succeeded', 200], ['a400', 'succeeded', 400], ['a400u', 'uncertain', 400], ['a400x', 'executing', 400]] as const) {
      db.run(sql`INSERT INTO admin_actions (id, action_id, class, status, origin, target_id, target_json, preview_json, preview_hash, preview_expires_at, created_at, target_fingerprint) VALUES (${id}, 'x.y', 'maintenance', ${st}, 'manual', 't', '{}', '{}', 'h', ${ago(days)}, ${ago(days)}, 'f')`)
    }
    const r = applyRetention(db, now)
    expect(r.actionsDeleted).toBe(1)
    const left = db.all<{ id: string }>(sql`SELECT id FROM admin_actions ORDER BY id`).map((x) => x.id)
    expect(left).toEqual(['a200', 'a400u', 'a400x'])
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_backups`)!.n).toBe(1)
  })
})

describe('named job classes', () => {
  it('classes are unique, bounded, and the veto flags are as designed', () => {
    expect(new Set(JOB_CLASSES.map((c) => c.id)).size).toBe(JOB_CLASSES.length)
    for (const c of JOB_CLASSES) { expect(c.concurrency).toBeGreaterThanOrEqual(1); expect(c.maxRuntimeSec).toBeGreaterThan(0) }
    // Light probes and destination checks are cheap, read-only, and are never held back.
    expect(getJobClass('probe.light')).toMatchObject({ vetoable: false, yieldsToPlayback: false })
    expect(getJobClass('backup.destination')!.vetoable).toBe(false)
    // The class the existing governor already governs.
    expect(getJobClass('intelligence.index')).toMatchObject({ vetoable: true, yieldsToPlayback: true })
  })
  it('probes map onto classes by weight; every shipped probe is classed', () => {
    for (const p of PROBES) expect(getJobClass(probeJobClass(p))).toBeTruthy()
    expect(probeJobClass({ heavy: true })).toBe('probe.heavy')
    expect(probeJobClass({ heavy: false })).toBe('probe.light')
  })
})

describe('one closed outbound policy', () => {
  it('nothing is allowed in Wave IX and every request is denied with a fixed reason', () => {
    expect(OUTBOUND_PURPOSES).toEqual([])
    expect(outboundAllowed()).toBe(false)
    expect(() => checkOutbound('telemetry', 'https://example.com/')).toThrow(OutboundDenied)
    try { checkOutbound('telemetry', 'https://example.com/') } catch (e) { expect((e as OutboundDenied).reason).toBe('unknown_purpose') }
  })
  it('the administration sources never reach for the network or a subprocess', () => {
    const base = join(__dirname, '../src/services/admin')
    const forbidden = [/from ['"](node:)?(https?|net|tls|dgram|dns|child_process|worker_threads)['"]/, /require\(['"](node:)?(https?|net|tls|dgram|dns|child_process)['"]\)/, /\bfetch\s*\(/, /\bXMLHttpRequest\b/, /\bWebSocket\b/, /from ['"](undici|axios|node-fetch|got|ws)['"]/, /\bnew EventSource\b/]
    const hits: string[] = []
    for (const f of readdirSync(base).filter((x) => x.endsWith('.ts'))) {
      const src = readFileSync(join(base, f), 'utf8')
      for (const re of forbidden) if (re.test(src)) hits.push(`${f}: ${re}`)
    }
    expect(hits).toEqual([])
  })
})
