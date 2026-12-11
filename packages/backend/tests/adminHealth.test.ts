/**
 * Wave IX-A — proactive health: probes, deterministic rules, the findings ledger and its lifecycle, administrator
 * authorization. Synthetic Homes only; the clock is injected so every expectation is exact.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { rmSync } from 'fs'
import { sql } from 'drizzle-orm'
import { createTestApp, createUser, createLocalLibrary, type TestApp, type TestDb } from './helpers/fixtures'
import { seedItems } from './helpers/intelFixtures'
import { makeContext } from '../src/services/admin/context'
import { runHealthCycle, evaluateRules, runProbes } from '../src/services/admin/engine'
import { PROBES, RULES, validateRegistry } from '../src/services/admin/registry'
import { acknowledgeFinding, findingEvents, listFindings, resolveFinding, snoozeFinding, summarize, unacknowledgeFinding } from '../src/services/admin/ledger'
import { DEFAULT_ADMIN_SETTINGS, AdminSettingsError, validateAdminSettings } from '../src/services/admin/settings'
import { canonical, safeText } from '../src/services/admin/text'
import type { ProbeDef } from '../src/services/admin/probeKit'
import type { AdminContext, ProbeResult } from '../src/services/admin/types'

let app: TestApp, db: TestDb, dir: string, nodeId: string, adminCookie: string, userCookie: string
let clock = new Date('2026-12-12T10:00:00.000Z')
const at = (mins: number) => { clock = new Date(clock.getTime() + mins * 60_000) }
let ctx: AdminContext

beforeAll(async () => {
  const h = await createTestApp('adminhealth')
  app = h.app; db = h.db; dir = h.testDir; nodeId = h.localNodeId; adminCookie = h.adminCookie
  userCookie = (await createUser(db, app, 'member1')).cookie
})
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })
beforeEach(() => {
  clock = new Date('2026-12-12T10:00:00.000Z')
  ctx = makeContext(db, dir, nodeId, { now: () => clock, uptimeSec: () => 3600, busy: () => false })
  db.run(sql`DELETE FROM admin_findings`); db.run(sql`DELETE FROM admin_rule_state`); db.run(sql`DELETE FROM enrichment_jobs`); db.run(sql`DELETE FROM admin_job_runs`)
})

describe('registry', () => {
  it('has unique rule and probe ids, valid versions, and only known probe dependencies', () => {
    expect(validateRegistry()).toEqual([])
    expect(RULES.length).toBeGreaterThanOrEqual(10)
  })
})

async function addJobs(n: number, status: 'pending' | 'failed' | 'running', ageMinutes = 0, libName = 'Films') {
  const lib = (db.all<{ id: string }>(sql`SELECT id FROM libraries WHERE name = ${libName}`)[0]?.id) ?? await createLocalLibrary(db, nodeId, libName, `${dir}/lib-${libName}`)
  const ids = seedItems(db, Array.from({ length: n }, (_, i) => ({ library: lib, title: `Item ${libName} ${i}` })))
  const t = clock.getTime() - ageMinutes * 60_000
  for (const id of ids) db.run(sql`INSERT INTO enrichment_jobs (id, media_item_id, status, attempts, max_attempts, created_at, updated_at) VALUES (${crypto.randomUUID()}, ${id}, ${status}, 0, 3, ${t}, ${t})`)
}

describe('findings are produced by deterministic rules over probe facts', () => {
  it('a backlog that is not draining is an action finding with its facts, rule identity and observation time', async () => {
    await addJobs(600, 'pending', 60 * 30)
    await runHealthCycle(ctx, { trigger: 'manual' })
    const f = listFindings(db, { ruleId: 'jobs.enrichment_backlog' }).findings
    expect(f).toHaveLength(1)
    expect(f[0]).toMatchObject({ ruleId: 'jobs.enrichment_backlog', ruleVersion: 1, severity: 'action', status: 'open', subjectKind: 'queue', verification: 'current', occurrence: 1, observationCount: 1 })
    expect(f[0].facts).toMatchObject({ pending: 600, running: 0, oldestPendingAgeHours: 30 })
    expect(f[0].observedAt).toBe(clock.toISOString())
    expect(f[0].remedies.some((r) => r.actionId === 'enrichment.retry_failed')).toBe(true)
    expect(f[0].uncertainty.length).toBeGreaterThan(0)
  })

  it('identical facts give identical findings, and a repeat observation updates the same row instead of adding one', async () => {
    await addJobs(600, 'pending', 60 * 30)
    await runHealthCycle(ctx); const first = listFindings(db, {}).findings
    await runHealthCycle(ctx); const second = listFindings(db, {}).findings
    expect(second.map((f) => f.id)).toEqual(first.map((f) => f.id))
    expect(second.find((f) => f.ruleId === 'jobs.enrichment_backlog')!.observationCount).toBe(2)
    const strip = (xs: typeof first) => xs.map((f) => canonical({ r: f.ruleId, v: f.ruleVersion, s: f.severity, t: f.title, e: f.explanation, k: f.subjectId, rem: f.remedies }))
    expect(strip(second)).toEqual(strip(first))
  })

  it('rules are pure: the same probe results evaluate identically, in a stable order', async () => {
    await addJobs(30, 'failed')
    const probes = await runProbes(ctx, PROBES)
    const a = evaluateRules(RULES, probes, DEFAULT_ADMIN_SETTINGS, clock), b = evaluateRules(RULES, probes, DEFAULT_ADMIN_SETTINGS, clock)
    expect(canonical(a.map((e) => e.drafts))).toBe(canonical(b.map((e) => e.drafts)))
  })

  it('severity follows the thresholds in the settings', async () => {
    await addJobs(10, 'failed')
    await runHealthCycle(ctx)
    expect(listFindings(db, { ruleId: 'jobs.enrichment_failed' }).findings[0].severity).toBe('attention')
    db.run(sql`DELETE FROM enrichment_jobs`)
    await addJobs(3, 'failed')
    await runHealthCycle(ctx)
    expect(listFindings(db, { ruleId: 'jobs.enrichment_failed' }).findings[0].severity).toBe('info')
  })

  it('flags a library that says it is scanning when nothing is, and a stuck status clears after a complete check shows it is gone', async () => {
    const lib = await createLocalLibrary(db, nodeId, 'Stuck', `${dir}/stuck`)
    db.run(sql`UPDATE libraries SET scan_status = 'scanning', updated_at = ${new Date(clock.getTime() - 20 * 60_000).toISOString()} WHERE id = ${lib}`)
    await runHealthCycle(ctx)
    const f = listFindings(db, { ruleId: 'libraries.scan_stalled' }).findings
    expect(f).toHaveLength(1)
    expect(f[0].subjectId).toBe(lib)
    expect(f[0].remedies[0].actionId).toBe('library.scan')
    db.run(sql`UPDATE libraries SET scan_status = 'idle' WHERE id = ${lib}`)
    at(30); await runHealthCycle(ctx)
    expect(listFindings(db, { ruleId: 'libraries.scan_stalled' }).findings[0]).toMatchObject({ status: 'resolved', resolution: 'auto' })
  })

  it('does not flag a scan that has only just started (no race with the scan route)', async () => {
    const lib = await createLocalLibrary(db, nodeId, 'Fresh', `${dir}/fresh`)
    db.run(sql`UPDATE libraries SET scan_status = 'scanning', updated_at = ${clock.toISOString()} WHERE id = ${lib}`)
    await runHealthCycle(ctx)
    expect(listFindings(db, { ruleId: 'libraries.scan_stalled' }).findings).toHaveLength(0)
  })

  it('reports an overdue job and treats an unobservable one as unknown, not overdue and not healthy', async () => {
    at(60 * 24 * 10)
    ctx = makeContext(db, dir, nodeId, { now: () => clock, uptimeSec: () => 5 * 86_400, busy: () => false })
    await runHealthCycle(ctx)
    const ids = listFindings(db, { ruleId: 'jobs.overdue' }).findings.map((f) => f.subjectId)
    expect(ids).toContain('audit_pruner')
    expect(ids).not.toContain('tombstone_pruner')
  })
})

describe('unknown is not healthy', () => {
  const broken: ProbeDef = { id: 'enrichment', heavy: false, run: () => { throw Object.assign(new Error('/secret/path exploded'), { code: 'SQLITE_BUSY' }) } }

  it('a probe that fails does not resolve an existing finding; the finding is marked unverified and a meta finding says the check could not run', async () => {
    await addJobs(600, 'pending', 60 * 30)
    await runHealthCycle(ctx)
    const before = listFindings(db, { ruleId: 'jobs.enrichment_backlog' }).findings[0]
    db.run(sql`DELETE FROM enrichment_jobs`) // the problem is gone, but the probe cannot see that
    at(30)
    await runHealthCycle(ctx, { probes: PROBES.map((p) => (p.id === 'enrichment' ? broken : p)) })
    const after = listFindings(db, { ruleId: 'jobs.enrichment_backlog' }).findings[0]
    expect(after.id).toBe(before.id)
    expect(after.status).toBe('open')
    expect(after.verification).toBe('unverified')
    const meta = listFindings(db, { ruleId: 'maintenance.probe_unavailable' }).findings
    expect(meta).toHaveLength(1)
    expect(meta[0].facts).toEqual({ probe: 'enrichment', errorCode: 'SQLITE_BUSY' })
    expect(JSON.stringify(meta[0])).not.toContain('secret')
    // A later complete check resolves both.
    at(30); await runHealthCycle(ctx)
    expect(listFindings(db, { ruleId: 'jobs.enrichment_backlog' }).findings[0].status).toBe('resolved')
    expect(listFindings(db, { ruleId: 'maintenance.probe_unavailable' }).findings[0].status).toBe('resolved')
  })

  it('a rule that throws neither creates nor resolves anything', async () => {
    await addJobs(600, 'pending', 60 * 30)
    await runHealthCycle(ctx)
    const evals = evaluateRules([{ ...RULES.find((r) => r.id === 'jobs.enrichment_backlog')!, evaluate: () => { throw new Error('boom') } }], await runProbes(ctx, PROBES), DEFAULT_ADMIN_SETTINGS, clock)
    expect(evals[0]).toMatchObject({ complete: false, drafts: [] })
  })

  it('heavy probes yield to playback: they answer unavailable (deferred), never ok', async () => {
    const heavy: ProbeDef = { id: 'jobs', heavy: true, run: () => { throw new Error('must not run') } }
    const r = await runProbes(makeContext(db, dir, nodeId, { now: () => clock, busy: () => true }), [heavy])
    expect(r.jobs).toMatchObject({ status: 'unavailable', errorCode: 'deferred_busy' })
  })

  it('a partial probe can raise findings but cannot resolve them', () => {
    const rule = RULES.find((r) => r.id === 'jobs.enrichment_failed')!
    const partial: Record<string, ProbeResult> = { enrichment: { probe: 'enrichment', status: 'partial', observedAt: clock.toISOString(), facts: { failed: 4, recentErrors: [] }, truncated: true } }
    const [e] = evaluateRules([rule], partial, DEFAULT_ADMIN_SETTINGS, clock)
    expect(e.drafts).toHaveLength(1)
    expect(e.complete).toBe(false)
  })
})

describe('lifecycle: acknowledgement is not resolution', () => {
  const admin = 'admin-user-1'
  async function open() {
    await addJobs(30, 'failed'); await runHealthCycle(ctx, { only: ['enrichment'] })
    return listFindings(db, { ruleId: 'jobs.enrichment_failed' }).findings[0]
  }

  it('acknowledged and snoozed findings stay unresolved in every count, and say who and when', async () => {
    const f = await open()
    expect(summarize(db).unresolved).toBe(1)
    const r = acknowledgeFinding(db, f.id, admin, clock, 'known; waiting on the provider')
    expect(r.ok && r.finding).toMatchObject({ status: 'acknowledged', acknowledgedBy: admin })
    expect(summarize(db)).toMatchObject({ open: 0, acknowledged: 1, resolved: 0, unresolved: 1 })
    expect(snoozeFinding(db, f.id, admin, clock, new Date(clock.getTime() + 86_400_000).toISOString()).ok).toBe(true)
    expect(summarize(db)).toMatchObject({ snoozed: 1, unresolved: 1, resolved: 0 })
    expect(findingEvents(db, f.id).map((e) => e.kind)).toEqual(expect.arrayContaining(['detected', 'acknowledged', 'snoozed']))
  })

  it('a snooze that runs out reopens the finding; it never resolves it', async () => {
    const f = await open()
    snoozeFinding(db, f.id, admin, clock, new Date(clock.getTime() + 3_600_000).toISOString())
    at(120); await runHealthCycle(ctx)
    const g = listFindings(db, { ruleId: 'jobs.enrichment_failed' }).findings[0]
    expect(g.status).toBe('open')
    expect(findingEvents(db, f.id).map((e) => e.kind)).toContain('unsnoozed')
  })

  it('a worse problem than the acknowledged one is not hidden by the acknowledgement', async () => {
    await addJobs(600, 'pending', 60) // backlog, but young: attention
    await runHealthCycle(ctx)
    const b = listFindings(db, { ruleId: 'jobs.enrichment_backlog' }).findings[0]
    expect(b.severity).toBe('attention')
    acknowledgeFinding(db, b.id, admin, clock)
    db.run(sql`UPDATE enrichment_jobs SET created_at = ${clock.getTime() - 40 * 3_600_000} WHERE status = 'pending'`) // now stuck for 40 hours: action
    at(5); await runHealthCycle(ctx)
    const worse = listFindings(db, { ruleId: 'jobs.enrichment_backlog' }).findings[0]
    expect(worse).toMatchObject({ severity: 'action', status: 'open', acknowledgedAt: null })
    expect(findingEvents(db, b.id).map((e) => e.kind)).toEqual(expect.arrayContaining(['escalated', 'severity_changed']))
  })

  it('manual resolution is a note, not a verdict: if the condition persists the finding reopens with its history', async () => {
    const f = await open()
    expect(resolveFinding(db, f.id, admin, clock, 'fixed it').ok).toBe(true)
    expect(listFindings(db, { ruleId: 'jobs.enrichment_failed' }).findings[0]).toMatchObject({ status: 'resolved', resolution: 'manual', resolvedBy: admin })
    at(30); await runHealthCycle(ctx)
    const again = listFindings(db, { ruleId: 'jobs.enrichment_failed' }).findings
    expect(again).toHaveLength(1) // same row, not a duplicate
    expect(again[0]).toMatchObject({ id: f.id, status: 'open', occurrence: 2, resolvedAt: null })
    const kinds = findingEvents(db, f.id).map((e) => e.kind)
    expect(kinds).toEqual(expect.arrayContaining(['detected', 'resolved', 'reopened']))
    const reopened = findingEvents(db, f.id).find((e) => e.kind === 'reopened')!
    expect(reopened.detail).toMatchObject({ occurrence: 2, previousResolution: 'manual' })
  })

  it('a problem that returns after being auto-resolved keeps its lifecycle history', async () => {
    const f = await open()
    db.run(sql`DELETE FROM enrichment_jobs`); at(30); await runHealthCycle(ctx)
    expect(listFindings(db, { ruleId: 'jobs.enrichment_failed' }).findings[0].status).toBe('resolved')
    await addJobs(30, 'failed'); at(30); await runHealthCycle(ctx)
    const g = listFindings(db, { ruleId: 'jobs.enrichment_failed' }).findings[0]
    expect(g).toMatchObject({ id: f.id, status: 'open', occurrence: 2 })
    expect(findingEvents(db, f.id).filter((e) => e.kind === 'resolved' || e.kind === 'reopened')).toHaveLength(2)
  })

  it('rejects impossible transitions and out-of-range snoozes', async () => {
    const f = await open()
    expect(unacknowledgeFinding(db, f.id, admin, clock)).toMatchObject({ ok: false, code: 'invalid_state' })
    expect(snoozeFinding(db, f.id, admin, clock, 'tomorrow')).toMatchObject({ ok: false, code: 'invalid_until' })
    expect(snoozeFinding(db, f.id, admin, clock, new Date(clock.getTime() + 200 * 86_400_000).toISOString())).toMatchObject({ ok: false, code: 'invalid_until' })
    resolveFinding(db, f.id, admin, clock)
    expect(acknowledgeFinding(db, f.id, admin, clock)).toMatchObject({ ok: false, code: 'already_resolved' })
    expect(acknowledgeFinding(db, 'nope', admin, clock)).toMatchObject({ ok: false, code: 'not_found' })
  })

  it('every lifecycle decision is written to the administrative action ledger', async () => {
    const f = await open()
    acknowledgeFinding(db, f.id, admin, clock)
    const rows = db.all<{ action_id: string; actor_user_id: string; status: string; target_id: string }>(sql`SELECT action_id, actor_user_id, status, target_id FROM admin_actions WHERE target_id = ${f.id}`)
    expect(rows).toEqual([{ action_id: 'finding.acknowledge', actor_user_id: admin, status: 'succeeded', target_id: f.id }])
  })
})

describe('bounds and untrusted text', () => {
  it('control characters and bidi overrides in metadata or file names are stripped and long text is capped', () => {
    const hostile = 'Movie‮\u0000\n\r\t<script>alert(1)</script>' + 'x'.repeat(500)
    const s = safeText(hostile, 100)
    expect(s.length).toBeLessThanOrEqual(100)
    expect(s).not.toMatch(/[\u0000-\u001f‮]/)
  })
  it('oversized fact payloads are replaced with a bounded marker instead of stored', async () => {
    const { reconcile } = await import('../src/services/admin/ledger')
    const rule = RULES[0]
    reconcile(db, [{ rule, complete: true, drafts: [{ ruleId: rule.id, ruleVersion: 1, subjectKind: 'job', subjectId: 'big', subjectLabel: 'big', severity: 'info', title: 't', explanation: 'e', facts: { blob: 'y'.repeat(50_000) }, observedAt: clock.toISOString(), remedies: [], uncertainty: [] }] }], clock)
    const f = listFindings(db, {}).findings.find((x) => x.subjectId === 'big')!
    expect(JSON.stringify(f.facts).length).toBeLessThan(500)
    expect(f.facts).toMatchObject({ truncated: true })
  })
})

describe('settings validation', () => {
  it('accepts a valid partial update and rejects out-of-range, unknown and inconsistent values', () => {
    expect(validateAdminSettings({ thresholds: { walWarnMb: 512 } }).thresholds.walWarnMb).toBe(512)
    expect(() => validateAdminSettings({ thresholds: { walWarnMb: -1 } })).toThrow(AdminSettingsError)
    expect(() => validateAdminSettings({ thresholds: { nope: 1 } })).toThrow(/Unknown/)
    expect(() => validateAdminSettings({ retention: { resolvedFindingsDays: 1 } })).toThrow()
    expect(() => validateAdminSettings({ thresholds: { storageFreeActionPct: 30, storageFreeWarnPct: 20 } })).toThrow(/lower/)
    expect(() => validateAdminSettings({ governorVeto: { enabled: 'yes' } })).toThrow()
    expect(() => validateAdminSettings({ surprise: 1 })).toThrow(/Unknown/)
  })
  it('defaults match the approved retention and the veto layer is OFF', () => {
    expect(DEFAULT_ADMIN_SETTINGS.retention).toEqual({ resolvedFindingsDays: 180, actionLedgerDays: 365, diagnosticSamplesDays: 30, trendDays: 180 })
    expect(DEFAULT_ADMIN_SETTINGS.governorVeto.enabled).toBe(false)
    expect(DEFAULT_ADMIN_SETTINGS.maintenance.window).toBeNull()
  })
})

describe('administrator authorization on the health API', () => {
  const routes: Array<[string, string, unknown?]> = [
    ['GET', '/api/v1/admin/health/summary'], ['GET', '/api/v1/admin/health/findings'], ['GET', '/api/v1/admin/health/findings/x'], ['GET', '/api/v1/admin/health/rules'],
    ['GET', '/api/v1/admin/health/jobs'], ['GET', '/api/v1/admin/health/settings'], ['PUT', '/api/v1/admin/health/settings', {}], ['POST', '/api/v1/admin/health/probes/run', {}],
    ['POST', '/api/v1/admin/health/findings/x/acknowledge', {}], ['POST', '/api/v1/admin/health/findings/x/snooze', {}], ['POST', '/api/v1/admin/health/findings/x/resolve', {}],
  ]
  it('anonymous requests get 401 and ordinary members get 403 on every route; findings never reach members', async () => {
    for (const [method, url, payload] of routes) {
      const anon = await app.inject({ method: method as 'GET', url, ...(payload ? { payload } : {}) })
      expect(anon.statusCode, `${method} ${url} anon`).toBe(401)
      const member = await app.inject({ method: method as 'GET', url, headers: { cookie: userCookie }, ...(payload ? { payload } : {}) })
      expect(member.statusCode, `${method} ${url} member`).toBe(403)
      expect(member.body).not.toContain('finding')
    }
  })

  it('an administrator sees the summary, findings, detail with history, and can run the lifecycle over HTTP', async () => {
    await addJobs(30, 'failed'); await runHealthCycle(ctx)
    const sum = (await app.inject({ method: 'GET', url: '/api/v1/admin/health/summary', headers: { cookie: adminCookie } })).json()
    expect(sum.data.status).toBe('attention')
    expect(sum.data.lastCheck.probes.enrichment.status).toBe('ok')
    const list = (await app.inject({ method: 'GET', url: '/api/v1/admin/health/findings?status=unresolved', headers: { cookie: adminCookie } })).json()
    const f = list.data.findings.find((x: { ruleId: string }) => x.ruleId === 'jobs.enrichment_failed')
    const ack = await app.inject({ method: 'POST', url: `/api/v1/admin/health/findings/${f.id}/acknowledge`, headers: { cookie: adminCookie }, payload: { note: 'seen' } })
    expect(ack.json().data.finding.status).toBe('acknowledged')
    const detail = (await app.inject({ method: 'GET', url: `/api/v1/admin/health/findings/${f.id}`, headers: { cookie: adminCookie } })).json()
    expect(detail.data.events.map((e: { kind: string }) => e.kind)).toContain('acknowledged')
    const sum2 = (await app.inject({ method: 'GET', url: '/api/v1/admin/health/summary', headers: { cookie: adminCookie } })).json()
    expect(sum2.data.summary.unresolved).toBeGreaterThanOrEqual(1) // acknowledged is still unresolved
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/health/findings?status=bogus', headers: { cookie: adminCookie } })).statusCode).toBe(400)
    expect((await app.inject({ method: 'POST', url: `/api/v1/admin/health/findings/${f.id}/snooze`, headers: { cookie: adminCookie }, payload: { until: 'soon' } })).statusCode).toBe(400)
  })

  it('the probe-run route answers 202 at once and the cycle then records a run', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/admin/health/probes/run', headers: { cookie: adminCookie }, payload: {} })
    expect(res.statusCode).toBe(202)
    for (let i = 0; i < 50 && !db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_job_runs`)?.n; i++) await new Promise((r) => setTimeout(r, 40))
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_job_runs WHERE job = 'probes'`)!.n).toBeGreaterThan(0)
  })

  it('settings can be read and changed by an administrator only, with validation', async () => {
    const bad = await app.inject({ method: 'PUT', url: '/api/v1/admin/health/settings', headers: { cookie: adminCookie }, payload: { thresholds: { walWarnMb: 0 } } })
    expect(bad.statusCode).toBe(400)
    const good = await app.inject({ method: 'PUT', url: '/api/v1/admin/health/settings', headers: { cookie: adminCookie }, payload: { thresholds: { walWarnMb: 300 } } })
    expect(good.json().data.thresholds.walWarnMb).toBe(300)
    await app.inject({ method: 'PUT', url: '/api/v1/admin/health/settings', headers: { cookie: adminCookie }, payload: { thresholds: { walWarnMb: 256 } } })
  })
})
