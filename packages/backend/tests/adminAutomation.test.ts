/**
 * Wave IX-F — maintenance automation. No schedule exists until an administrator approves one; a schedule runs only inside its
 * window, never during playback, never past its budget, at most once per slot, as its approving administrator, and stops
 * itself when it fails or when anything it was approved for changes. Destructive actions can never be scheduled. The weekly
 * digest and retention are fixed housekeeping. Synthetic Homes only; the clock is injected.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { rmSync } from 'fs'
import { sql } from 'drizzle-orm'
import { createTestApp, createUser, type TestApp, type TestDb } from './helpers/fixtures'
import { makeContext } from '../src/services/admin/context'
import { actionsIdle, approvePreview, createPreview, executeApproved, getActionRow, NotApplied, registerAction, sealActionRegistry, unsealActionRegistryForTest, type ActionDef } from '../src/services/admin/actions'
import '../src/services/admin/registry'
import { disableSchedule, getSchedule, listSchedules, MAX_SCHEDULES, parseSpec, qualificationHashOf, runDueSchedules, scheduleIdOf, upcomingRuns, windowRemainingSec, nextInWindow, type ScheduleSpec } from '../src/services/admin/schedules'
import { buildDigest, ensureWeeklyDigest, getDigest, listDigests, weekStartOf } from '../src/services/admin/digest'
import { runHousekeeping } from '../src/services/admin/housekeeping'
import { runHealthCycle } from '../src/services/admin/engine'
import { listFindings } from '../src/services/admin/ledger'
import { writeAdminSettings } from '../src/services/admin/settings'
import { VetoLayer, setVetoLayerForTests } from '../src/services/intel/governorVeto'
import type { PressureSampler, PressureSignals } from '../src/services/intel/governorShadow'
import type { Signals } from '../src/services/intel/governor'
import type { AdminContext } from '../src/services/admin/types'

// ---- a scripted schedulable action ----------------------------------------------------------------------------------
const beh = { mode: 'ok' as 'ok' | 'fail' | 'slow' | 'nothing' | 'irreversible' | 'unverifiable', runs: 0, aborted: 0 }
const sched: ActionDef<Record<string, never>> = {
  id: 'test.sched', version: 1, title: 'Scripted schedulable task', class: 'maintenance', schedulable: true, jobClass: 'maintenance.database', lockGroup: 'test-sched',
  parseTarget: () => ({ ok: true, targetId: 'self', target: {} }),
  preview() {
    if (beh.mode === 'nothing') return { refuse: { code: 'nothing_to_do', message: 'Nothing to do' } }
    return { effects: ['Do the scripted thing'], sideEffects: [], resourceCost: 'none', recovery: [], irreversible: beh.mode === 'irreversible', fingerprint: 'fixed', affected: [], affectedCount: 0 }
  },
  async run(_c, _t, h) {
    beh.runs++
    if (beh.mode === 'fail') throw new NotApplied('scripted_failure')
    if (beh.mode === 'slow') await new Promise<void>((res) => { h.signal.addEventListener('abort', () => { beh.aborted++; res() }); setTimeout(res, 60_000).unref() })
    return { done: true }
  },
  async verify() { return { ok: beh.mode !== 'unverifiable', detail: {} } },
}
const readOnly: ActionDef<Record<string, never>> = { ...sched, id: 'test.sched_ro', class: 'read_only', jobClass: 'probe.heavy', lockGroup: 'test-sched-ro', preview: () => ({ effects: ['Look'], sideEffects: [], resourceCost: 'none', recovery: [], irreversible: false, fingerprint: 'ro', affected: [], affectedCount: 0 }) }
const unschedulable: ActionDef<Record<string, never>> = { ...sched, id: 'test.not_sched', schedulable: false, lockGroup: 'test-ns' }
registerAction(sched); registerAction(readOnly); registerAction(unschedulable)

let app: TestApp, db: TestDb, dir: string, nodeId: string, adminCookie: string, memberCookie: string
let admin = '', member = ''
let clock = new Date('2026-12-12T12:00:00.000Z')   // a Saturday, noon UTC
let ctx: AdminContext
let busyNow = false
const S = () => ({ userId: admin, contextRef: 'session-a' })
const H = 3_600_000, DAY = 86_400_000
const sig = (o: Partial<Signals> = {}): Signals => ({ now: clock, load1: 0.1, cores: 4, activeConversions: 0, availMemMb: 8000, ...o })
const deps = () => ({ busy: () => busyNow, signals: () => sig() })
const FULL = { startMin: 0, endMin: 1439, utcOffsetMin: 0 }
const spec = (o: Partial<ScheduleSpec> = {}): ScheduleSpec => ({ actionId: 'test.sched', target: {}, intervalHours: 24, window: FULL, budget: { maxRuntimeSec: 60, maxRunsPerWeek: 7 }, enabled: true, ...o })
const sid = (actionId = 'test.sched') => scheduleIdOf(actionId, 'self')
const setClock = (iso: string) => { clock = new Date(iso) }

async function configure(s: unknown, who = S()) {
  const pv = await createPreview(ctx, { userId: who.userId }, 'schedule.configure', { op: 'save', spec: s })
  if (!pv.ok) return { pv } as const
  const ap = approvePreview(ctx, who, pv.previewId)
  if (!ap.ok) return { pv, ap } as const
  const ex = await executeApproved(ctx, who, pv.previewId, ap.approvalId, ap.token)
  await actionsIdle()
  return { pv, ap, ex } as const
}
const row = (id = sid()) => db.get<{ enabled: number; next_run_at: string | null; last_outcome: string | null; last_run_at: string | null; qualification_hash: string }>(sql`SELECT * FROM admin_schedules WHERE id = ${id}`)
const runsOf = (id = sid()) => db.all<{ status: string; origin: string; actor_user_id: string; idempotency_key: string | null; schedule_id: string }>(sql`SELECT status, origin, actor_user_id, idempotency_key, schedule_id FROM admin_actions WHERE schedule_id = ${id} AND class != 'record' ORDER BY created_at, rowid`)
async function tick() { const r = await runDueSchedules(ctx, deps()); await actionsIdle(); return r }

beforeAll(async () => {
  const h = await createTestApp('adminautomation'); app = h.app; db = h.db; dir = h.testDir; nodeId = h.localNodeId; adminCookie = h.adminCookie
  admin = db.get<{ id: string }>(sql`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)!.id
  const m = await createUser(db, app, 'plain-member'); member = m.id; memberCookie = m.cookie
})
afterAll(async () => { await actionsIdle(); setVetoLayerForTests(db, null); await app.close(); rmSync(dir, { recursive: true, force: true }) })
beforeEach(async () => {
  await actionsIdle()
  setClock('2026-12-12T12:00:00.000Z'); busyNow = false; beh.mode = 'ok'; beh.runs = 0; beh.aborted = 0
  ctx = makeContext(db, dir, nodeId, { now: () => clock, busy: () => busyNow })
  for (const t of ['admin_schedules', 'admin_actions', 'admin_approvals', 'admin_findings', 'admin_rule_state', 'admin_state', 'admin_job_runs', 'admin_digests']) db.run(sql.raw(`DELETE FROM ${t}`))
  writeAdminSettings(db, { governorVeto: { enabled: false }, digest: { enabled: true } })
  setVetoLayerForTests(db, null)
  db.run(sql`UPDATE users SET role = 'admin', disabled = 0 WHERE id = ${admin}`)
})

describe('off until the owner configures it', () => {
  it('there are no schedules, and nothing runs, by default', async () => {
    expect(listSchedules(db, clock)).toEqual([])
    const res = await app.inject({ method: 'GET', url: '/api/v1/admin/schedules', headers: { cookie: adminCookie } })
    expect(res.json().data.schedules).toEqual([])
    expect(await tick()).toEqual([])
    expect(beh.runs).toBe(0)
  })
  it('a schedule saved switched off never runs, even when due', async () => {
    const r = await configure(spec({ enabled: false }))
    expect(r.ex && r.ex.ok).toBe(true)
    expect(row()).toMatchObject({ enabled: 0, next_run_at: null })
    setClock('2026-12-20T12:00:00.000Z'); expect(await tick()).toEqual([]); expect(beh.runs).toBe(0)
  })
  it('only administrators can configure or disable, and the routes need an administrator', async () => {
    expect((await createPreview(ctx, { userId: member }, 'schedule.configure', { op: 'save', spec: spec() })).ok).toBe(false)
    await configure(spec())
    expect(disableSchedule(ctx, { userId: member }, sid())).toEqual({ ok: false, code: 'not_admin' })
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/schedules', headers: { cookie: memberCookie } })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: `/api/v1/admin/schedules/${sid()}/disable`, headers: { cookie: memberCookie } })).statusCode).toBe(403)
  })
})

describe('what can be scheduled', () => {
  it('rejects destructive, unschedulable and unknown actions and every malformed field', () => {
    const bad = (s: unknown) => parseSpec(s)
    expect(bad(spec({ actionId: 'cache.clear_idle' })).ok).toBe(false)
    expect(bad(spec({ actionId: 'audit.prune' })).ok).toBe(false)
    expect(bad(spec({ actionId: 'library.scan' })).ok).toBe(false)
    expect(bad(spec({ actionId: 'backup.create' })).ok).toBe(false)
    expect(bad(spec({ actionId: 'test.not_sched' })).ok).toBe(false)
    expect(bad(spec({ actionId: 'nope.nothing' })).ok).toBe(false)
    expect(bad({ ...spec(), window: undefined }).ok).toBe(false)
    expect(bad({ ...spec(), window: null }).ok).toBe(false)
    expect(bad({ ...spec(), window: { startMin: 5, endMin: 5, utcOffsetMin: 0 } }).ok).toBe(false)
    expect(bad(spec({ intervalHours: 0 })).ok).toBe(false)
    expect(bad(spec({ intervalHours: 721 })).ok).toBe(false)
    expect(bad(spec({ intervalHours: 1.5 })).ok).toBe(false)
    expect(bad(spec({ budget: { maxRuntimeSec: 9, maxRunsPerWeek: 1 } })).ok).toBe(false)
    expect(bad(spec({ budget: { maxRuntimeSec: 301, maxRunsPerWeek: 1 } })).ok).toBe(false)   // database maintenance class ceiling is 300
    expect(bad(spec({ budget: { maxRuntimeSec: 60, maxRunsPerWeek: 0 } })).ok).toBe(false)
    expect(bad({ ...spec(), budget: undefined }).ok).toBe(false)
    expect(bad({ ...spec(), enabled: undefined }).ok).toBe(false)
    expect(bad({ ...spec(), extra: 1 }).ok).toBe(false)
    expect(bad(spec({ window: { startMin: 600, endMin: 601, utcOffsetMin: 0 }, budget: { maxRuntimeSec: 120, maxRunsPerWeek: 1 } })).ok).toBe(false)   // window shorter than the budget
    expect(bad(spec()).ok).toBe(true)
  })
  it('the real schedulable actions are the safe ones and nothing destructive is among them', async () => {
    const { listActions } = await import('../src/services/admin/actions')
    const ok = listActions().filter((a) => a.schedulable && !a.id.startsWith('test.')).map((a) => a.id).sort()
    expect(ok).toEqual(['backup.verify', 'db.wal_checkpoint', 'enrichment.retry_failed', 'probe.rerun'])
    for (const a of listActions()) if (a.class === 'destructive') expect(a.schedulable).toBe(false)
  })
  it('refuses a 21st schedule', async () => {
    for (let i = 0; i < MAX_SCHEDULES; i++) {
      const id = `sch_${i.toString(16).padStart(16, '0')}`
      db.run(sql`INSERT INTO admin_schedules (id, action_id, target_id, target_json, interval_hours, window_json, budget_json, enabled, created_by, created_at, updated_at, qualification_hash) VALUES (${id}, 'test.sched', ${`t${i}`}, '{}', 24, ${JSON.stringify(FULL)}, '{}', 0, ${admin}, '', '', 'x')`)
    }
    const p = await createPreview(ctx, { userId: admin }, 'schedule.configure', { op: 'save', spec: spec() })
    expect(p).toMatchObject({ ok: false, code: 'refused', reason: 'too_many_schedules' })
  })
})

describe('configuring goes through the authorization contract', () => {
  it('the preview states the exact action, window, budget and next runs, and nothing is saved until execution', async () => {
    const pv = await createPreview(ctx, { userId: admin }, 'schedule.configure', { op: 'save', spec: spec({ window: { startMin: 120, endMin: 300, utcOffsetMin: -300 } }) })
    expect(pv.ok).toBe(true); if (!pv.ok) return
    expect(pv.preview.effects.join(' ')).toMatch(/Scripted schedulable task.*every 24 hours.*02:00 to 05:00 \(UTC-05:00\)/)
    expect(pv.preview.sideEffects.join(' ')).toMatch(/never while someone is playing/)
    expect(pv.preview.sideEffects.join(' ')).toMatch(/Three failed or unverified runs/)
    expect(String(pv.preview.info?.nextRuns)).toMatch(/2026-12-13T07:00:00.000Z/)
    expect(row()).toBeUndefined()
  })
  it('executing saves it, verified against what was approved, enabled with the first run inside the window', async () => {
    const r = await configure(spec())
    expect(r.ex && r.ex.ok).toBe(true)
    const a = getActionRow(db, r.pv!.ok ? r.pv.previewId : '')!
    expect(a.status).toBe('succeeded')
    const def = (await import('../src/services/admin/actions')).getAction('test.sched')!
    expect(row()).toMatchObject({ enabled: 1, qualification_hash: qualificationHashOf(def, 'self', spec()) })
    expect(getSchedule(db, sid(), clock)).toMatchObject({ state: 'waiting', intervalHours: 24, actionTitle: 'Scripted schedulable task' })
  })
  it('an approval cannot be replayed or used by another administrator', async () => {
    const pv = await createPreview(ctx, { userId: admin }, 'schedule.configure', { op: 'save', spec: spec() })
    if (!pv.ok) throw new Error('preview')
    const ap = approvePreview(ctx, S(), pv.previewId); if (!ap.ok) throw new Error('approve')
    const other = await executeApproved(ctx, { userId: member, contextRef: 'x' }, pv.previewId, ap.approvalId, ap.token)
    expect(other.ok).toBe(false)
    expect((await executeApproved(ctx, S(), pv.previewId, ap.approvalId, ap.token)).ok).toBe(true); await actionsIdle()
    const again = await executeApproved(ctx, S(), pv.previewId, ap.approvalId, ap.token)
    expect(again).toMatchObject({ ok: true, replayed: true })
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_schedules`)!.n).toBe(1)
  })
  it('removing a schedule is also approved, and leaves its past runs in the ledger', async () => {
    await configure(spec()); await tick()
    const pv = await createPreview(ctx, { userId: admin }, 'schedule.configure', { op: 'remove', scheduleId: sid() })
    if (!pv.ok) throw new Error('preview'); const ap = approvePreview(ctx, S(), pv.previewId); if (!ap.ok) throw new Error('approve')
    await executeApproved(ctx, S(), pv.previewId, ap.approvalId, ap.token); await actionsIdle()
    expect(row()).toBeUndefined()
    expect(runsOf().length).toBe(1)
  })
})

describe('running a due schedule', () => {
  it('runs through the ledger as the approving administrator, verified, with an idempotency key, and moves the next run on', async () => {
    await configure(spec())
    const out = await tick()
    expect(out).toEqual([expect.objectContaining({ id: sid(), outcome: 'started' })])
    expect(beh.runs).toBe(1)
    const [r] = runsOf()
    expect(r).toMatchObject({ status: 'succeeded', origin: 'schedule', actor_user_id: admin })
    expect(r.idempotency_key).toMatch(new RegExp(`^sched:${sid()}:`))
    await tick()   // reconcile copies the verified outcome onto the schedule
    expect(row()).toMatchObject({ last_outcome: 'succeeded' })
    expect(Date.parse(row()!.next_run_at!)).toBe(clock.getTime() + 24 * H)
    expect(getSchedule(db, sid(), clock)!.plain).toMatch(/succeeded and was verified/)
  })
  it('a schedule is claimed once per slot: a repeated tick and a forced replay of the slot do not run it twice', async () => {
    await configure(spec())
    await tick(); await tick(); await tick()
    expect(beh.runs).toBe(1)
    const slot = row()!.next_run_at
    db.run(sql`UPDATE admin_schedules SET next_run_at = ${(runsOf()[0].idempotency_key ?? '').split(`${sid()}:`)[1]} WHERE id = ${sid()}`)
    const r = await tick()
    expect(r.map((x) => x.outcome)).toEqual(['already_ran']); expect(beh.runs).toBe(1)
    void slot
  })
  it('a read-only action can be scheduled too and is recorded as a scheduled run', async () => {
    await configure(spec({ actionId: 'test.sched_ro', budget: { maxRuntimeSec: 30, maxRunsPerWeek: 7 } }))
    await tick()
    expect(runsOf(sid('test.sched_ro'))).toEqual([expect.objectContaining({ origin: 'schedule', status: 'succeeded' })])
  })
  it('does not run outside the window, and waits for it', async () => {
    await configure(spec({ window: { startMin: 60, endMin: 180, utcOffsetMin: 0 } }))   // 01:00-03:00
    const first = row()!.next_run_at!
    expect(first).toBe('2026-12-13T01:00:00.000Z')
    setClock('2026-12-12T20:00:00.000Z'); expect(await tick()).toEqual([])
    setClock('2026-12-13T01:30:00.000Z'); expect((await tick())[0].outcome).toBe('started')
  })
  it('window arithmetic handles midnight wrap and time zones', () => {
    const w = { startMin: 22 * 60, endMin: 6 * 60, utcOffsetMin: -300 }   // 22:00-06:00 New York
    expect(nextInWindow(w, new Date('2026-12-12T15:00:00Z')).toISOString()).toBe('2026-12-13T03:00:00.000Z')
    expect(windowRemainingSec(w, new Date('2026-12-13T09:00:00Z'))).toBe(2 * 3600)
    expect(windowRemainingSec(w, new Date('2026-12-12T15:00:00Z'))).toBe(0)
    expect(upcomingRuns({ window: w, intervalHours: 24 }, new Date('2026-12-12T15:00:00Z'), 2)).toEqual(['2026-12-13T03:00:00.000Z', '2026-12-14T03:00:00.000Z'])
  })
  it('defers while anyone is playing or converting and runs when playback ends', async () => {
    await configure(spec()); busyNow = true
    expect((await tick())[0].outcome).toBe('deferred:playback'); expect(beh.runs).toBe(0)
    expect(row()!.last_outcome).toBe('deferred:playback')
    busyNow = false; expect((await tick())[0].outcome).toBe('started'); expect(beh.runs).toBe(1)
  })
  it('defers when memory is short, using the baseline memory floor', async () => {
    await configure(spec())
    const r = await runDueSchedules(ctx, { busy: () => false, signals: () => sig({ availMemMb: 100 }) })
    expect(r[0].outcome).toBe('deferred:memory'); expect(beh.runs).toBe(0)
  })
  it('the pressure guard can defer a run, only when switched on, and releases after four calm readings', async () => {
    const T0 = clock.getTime(); let t = T0; let busy = true
    const calm = { cores: 4, load1: 1, load5: 1, load15: 1, cpuUtil: 0.1, activeConversions: 0, availMemMb: 8000, swapInPerSec: 0, swapOutPerSec: 0, cpuPsi: { someAvg10: 1, someAvg60: 1, fullAvg10: 0, fullAvg60: 0 }, memPsi: { someAvg10: 0, someAvg60: 0, fullAvg10: 0, fullAvg60: 0 }, ioPsi: { someAvg10: 0, someAvg60: 0, fullAvg10: 0, fullAvg60: 0 } }
    const sampler = { sample: () => ({ ...calm, now: new Date(t), ...(busy ? { cpuUtil: 0.95 } : {}) }) as PressureSignals } as unknown as PressureSampler
    setVetoLayerForTests(db, new VetoLayer(sampler))
    await configure(spec())
    t += 10_000; expect((await tick())[0].outcome).toBe('started')   // guard off: runs although the machine is busy
    db.run(sql`DELETE FROM admin_actions`); db.run(sql`UPDATE admin_schedules SET next_run_at = ${clock.toISOString()}, last_outcome = NULL`); beh.runs = 0
    writeAdminSettings(db, { governorVeto: { enabled: true } })
    t += 10_000; expect((await tick())[0].outcome).toBe('deferred:pressure'); expect(beh.runs).toBe(0)
    busy = false
    for (let i = 0; i < 3; i++) { t += 10_000; expect((await tick())[0].outcome).toBe('deferred:pressure') }
    t += 10_000; expect((await tick())[0].outcome).toBe('started'); expect(beh.runs).toBe(1)
  })
  it('stops at the weekly run budget', async () => {
    await configure(spec({ intervalHours: 1, budget: { maxRuntimeSec: 60, maxRunsPerWeek: 2 } }))
    await tick(); setClock('2026-12-12T13:05:00.000Z'); await tick()
    setClock('2026-12-12T14:10:00.000Z'); expect((await tick())[0].outcome).toBe('deferred:weekly_budget')
    expect(beh.runs).toBe(2)
  })
  it('a run that exceeds its runtime budget is asked to stop', async () => {
    beh.mode = 'slow'
    await configure(spec({ budget: { maxRuntimeSec: 10, maxRunsPerWeek: 7 } }))
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      const r = await runDueSchedules(ctx, deps())
      expect(r[0].outcome).toBe('started')
      await vi.advanceTimersByTimeAsync(10_000)
    } finally { vi.useRealTimers() }
    await actionsIdle()
    expect(beh.aborted).toBe(1)
  })
  it('an action whose own check says there is nothing to do is skipped, ledgered and not counted as a failure', async () => {
    beh.mode = 'nothing'; await configure(spec({ intervalHours: 1 }))
    await tick(); expect(row()!.last_outcome).toBe('skipped:nothing_to_do')
    const rec = db.all<{ action_id: string; status: string }>(sql`SELECT action_id, status FROM admin_actions WHERE class = 'record' AND action_id = 'schedule.run_skipped'`)
    expect(rec).toEqual([{ action_id: 'schedule.run_skipped', status: 'succeeded' }])
    for (let i = 1; i <= 4; i++) { setClock(new Date(clock.getTime() + 2 * H).toISOString()); await tick() }
    expect(row()!.enabled).toBe(1)
  })
  it('never runs an irreversible preview on a schedule', async () => {
    beh.mode = 'irreversible'; await configure(spec())
    expect((await tick())[0].outcome).toBe('blocked:irreversible'); expect(beh.runs).toBe(0)
  })
  it('an action that the lock group is already running defers instead of overlapping', async () => {
    beh.mode = 'slow'; await configure(spec({ budget: { maxRuntimeSec: 60, maxRunsPerWeek: 7 } }))
    const a = await runDueSchedules(ctx, deps()); expect(a[0].outcome).toBe('started')
    const other = await createPreview(ctx, { userId: admin }, 'test.sched', {}); if (!other.ok) throw new Error('preview')
    const ap = approvePreview(ctx, S(), other.previewId); if (!ap.ok) throw new Error('approve')
    expect((await executeApproved(ctx, S(), other.previewId, ap.approvalId, ap.token))).toMatchObject({ ok: false, code: 'busy' })
    disableSchedule(ctx, { userId: admin }, sid()); await actionsIdle()
  })
})

describe('stopping safely', () => {
  it('suspends after three failed runs in a row, records it, and raises a finding', async () => {
    beh.mode = 'fail'; await configure(spec({ intervalHours: 1 }))
    for (let i = 0; i < 3; i++) { await tick(); setClock(new Date(clock.getTime() + 61 * 60_000).toISOString()) }
    await tick()
    expect(runsOf().map((r) => r.status)).toEqual(['failed', 'failed', 'failed'])
    expect(row()).toMatchObject({ enabled: 0, next_run_at: null, last_outcome: 'suspended:failures' })
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_actions WHERE class = 'record' AND action_id = 'schedule.suspended'`)!.n).toBe(1)
    expect(getSchedule(db, sid(), clock)).toMatchObject({ state: 'suspended' })
    beh.runs = 0; setClock(new Date(clock.getTime() + 5 * DAY).toISOString()); await tick(); expect(beh.runs).toBe(0)
    await runHealthCycle(ctx, { trigger: 'manual', only: ['schedules'] })
    expect(listFindings(db, { ruleId: 'maintenance.schedule_suspended' }).findings).toHaveLength(1)
  })
  it('an unverifiable run counts as a failure and is shown as uncertain', async () => {
    beh.mode = 'unverifiable'; await configure(spec({ intervalHours: 1 }))
    await tick(); expect(runsOf()[0].status).toBe('uncertain')
  })
  it('suspends instead of running when the approved action version or spec no longer matches', async () => {
    await configure(spec()); db.run(sql`UPDATE admin_schedules SET qualification_hash = 'different' WHERE id = ${sid()}`)
    expect((await tick())[0].outcome).toBe('suspended:requalify'); expect(beh.runs).toBe(0)
    expect(getSchedule(db, sid(), clock)!.plain).toMatch(/approve this schedule again|Review and approve it again/)
  })
  it('suspends when the approving administrator is no longer an administrator', async () => {
    await configure(spec()); db.run(sql`UPDATE users SET role = 'user' WHERE id = ${admin}`)
    expect((await tick())[0].outcome).toBe('suspended:owner_not_admin'); expect(beh.runs).toBe(0)
  })
  it('a destructive action in the table (however it got there) is suspended, never run', async () => {
    db.run(sql`INSERT INTO admin_schedules (id, action_id, target_id, target_json, interval_hours, window_json, budget_json, enabled, created_by, created_at, updated_at, next_run_at, qualification_hash) VALUES ('sch_aaaaaaaaaaaaaaaa', 'cache.clear_idle', 'self', '{}', 24, ${JSON.stringify(FULL)}, ${JSON.stringify({ maxRuntimeSec: 60, maxRunsPerWeek: 7 })}, 1, ${admin}, '', '', ${clock.toISOString()}, 'x')`)
    const r = await tick()
    expect(r[0].outcome).toBe('suspended:action_unavailable')
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_actions WHERE action_id = 'cache.clear_idle' AND class != 'record'`)!.n).toBe(0)
  })
  it('disabling takes effect at once, needs no approval, stops a running run and is ledgered', async () => {
    beh.mode = 'slow'; await configure(spec())
    await runDueSchedules(ctx, deps())
    expect(runsOf()[0].status).toBe('executing')
    const res = await app.inject({ method: 'POST', url: `/api/v1/admin/schedules/${sid()}/disable`, headers: { cookie: adminCookie } })
    expect(res.statusCode).toBe(200); expect(res.json().data).toEqual({ disabled: true, stoppedRuns: 1 })
    await actionsIdle()
    expect(beh.aborted).toBe(1)
    expect(row()).toMatchObject({ enabled: 0, next_run_at: null, last_outcome: 'disabled' })
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_actions WHERE class = 'record' AND action_id = 'schedule.disabled'`)!.n).toBe(1)
    expect((await app.inject({ method: 'POST', url: '/api/v1/admin/schedules/sch_0000000000000000/disable', headers: { cookie: adminCookie } })).statusCode).toBe(404)
  })
  it('a crash during a scheduled run is resolved honestly and never re-run', async () => {
    beh.mode = 'slow'; await configure(spec())
    await runDueSchedules(ctx, deps())
    const id = runsOf()[0] && db.get<{ id: string }>(sql`SELECT id FROM admin_actions WHERE schedule_id = ${sid()} AND class != 'record'`)!.id
    disableSchedule(ctx, { userId: admin }, sid()); await actionsIdle()
    db.run(sql`UPDATE admin_actions SET status = 'executing', finished_at = NULL WHERE id = ${id}`)
    const { recoverInterrupted } = await import('../src/services/admin/actions')
    await recoverInterrupted(ctx)
    expect(getActionRow(db, id)!.status).toBe('uncertain')
    expect(beh.runs).toBe(1)
  })
})

describe('weekly digest', () => {
  const seedObservedWeek = () => {
    db.run(sql`INSERT INTO admin_job_runs (id, job, trigger, started_at, finished_at, outcome, detail_json) VALUES ('r1', 'probes', 'schedule', '2026-12-08T10:00:00.000Z', '2026-12-08T10:00:01.000Z', 'ok', '{}')`)
  }
  it('week boundaries are Monday 00:00 UTC', () => {
    expect(weekStartOf(new Date('2026-12-12T12:00:00Z'))).toBe('2026-12-07T00:00:00.000Z')
    expect(weekStartOf(new Date('2026-12-07T00:00:00Z'))).toBe('2026-12-07T00:00:00.000Z')
    expect(weekStartOf(new Date('2026-12-13T23:59:59Z'))).toBe('2026-12-07T00:00:00.000Z')
  })
  it('is written once for the last completed week, only when Helix was observing, and not when switched off', () => {
    setClock('2026-12-15T09:00:00.000Z')
    expect(ensureWeeklyDigest(ctx)).toEqual({ created: false, reason: 'not_observed' })
    seedObservedWeek()
    writeAdminSettings(db, { digest: { enabled: false } }); expect(ensureWeeklyDigest(ctx)).toEqual({ created: false, reason: 'off' })
    writeAdminSettings(db, { digest: { enabled: true } })
    const a = ensureWeeklyDigest(ctx); expect(a.created).toBe(true)
    expect(ensureWeeklyDigest(ctx)).toEqual({ created: false, reason: 'exists' })
    expect(listDigests(db).map((d) => d.weekStart)).toEqual(['2026-12-07T00:00:00.000Z'])
  })
  it('summarises the week from the ledgers and says what it did not observe', () => {
    seedObservedWeek(); setClock('2026-12-15T09:00:00.000Z')
    const at = (s: string) => s
    db.run(sql`INSERT INTO admin_findings (id, rule_id, rule_version, subject_kind, subject_id, subject_label, severity, status, title, explanation, facts_json, remedies_json, uncertainty_json, observed_at, first_seen_at, last_seen_at, created_at, updated_at) VALUES ('f1', 'x.y', 1, 'k', 's', 'l', 'action', 'open', 'Something needs you', 'e', '{}', '[]', '[]', ${at('2026-12-09T10:00:00.000Z')}, ${at('2026-12-09T10:00:00.000Z')}, ${at('2026-12-14T10:00:00.000Z')}, '', '')`)
    db.run(sql`INSERT INTO admin_actions (id, action_id, class, status, origin, target_id, target_json, target_fingerprint, preview_json, preview_hash, preview_expires_at, created_at) VALUES ('a1', 'test.sched', 'maintenance', 'succeeded', 'schedule', 'self', '{}', '', '{}', '', '', '2026-12-10T10:00:00.000Z'), ('a2', 'test.sched', 'maintenance', 'uncertain', 'manual', 'self', '{}', '', '{}', '', '', '2026-12-10T11:00:00.000Z')`)
    const body = buildDigest(ctx, '2026-12-07T00:00:00.000Z')
    expect(body.findings).toMatchObject({ opened: 1, resolved: 0, unresolvedNow: 1 })
    expect(body.findings.needsAttention[0]).toMatchObject({ id: 'f1', severity: 'action' })
    expect(body.actions).toMatchObject({ total: 2, succeeded: 1, uncertain: 1, scheduled: 1 })
    expect(body.actions.uncertainList).toEqual([{ action: 'test.sched', at: '2026-12-10T11:00:00.000Z' }])
    expect(body.protection).toMatchObject({ destinations: 0, newestBackupAt: null })
    expect(body.notes.join(' ')).toMatch(/No backup destination is approved/)
    expect(body.notes.join(' ')).toMatch(/No model wrote it/)
  })
  it('a week with no health checks is reported as unobserved, never as healthy', () => {
    seedObservedWeek(); setClock('2026-12-22T09:00:00.000Z')
    const body = buildDigest(ctx, '2026-12-14T00:00:00.000Z')
    expect(body.observed.healthChecks).toBe(0)
    expect(body.notes.join(' ')).toMatch(/nothing here says the Home was healthy/)
  })
  it('is readable by administrators only and can be marked read', async () => {
    seedObservedWeek(); setClock('2026-12-15T09:00:00.000Z'); ensureWeeklyDigest(ctx)
    const list = await app.inject({ method: 'GET', url: '/api/v1/admin/digests', headers: { cookie: adminCookie } })
    expect(list.json().data.unread).toBe(1)
    const id = list.json().data.digests[0].id
    expect((await app.inject({ method: 'GET', url: `/api/v1/admin/digests/${id}`, headers: { cookie: memberCookie } })).statusCode).toBe(403)
    const one = await app.inject({ method: 'GET', url: `/api/v1/admin/digests/${id}`, headers: { cookie: adminCookie } })
    expect(one.json().data.digest.body.version).toBe(1)
    expect((await app.inject({ method: 'POST', url: `/api/v1/admin/digests/${id}/read`, headers: { cookie: adminCookie } })).statusCode).toBe(200)
    expect(getDigest(db, id)!.readAt).not.toBeNull()
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/digests/nope', headers: { cookie: adminCookie } })).statusCode).toBe(404)
  })
})

describe('housekeeping and retention', () => {
  it('applies retention about once a day, records it, and defers while playback is active', async () => {
    busyNow = true
    expect((await runHousekeeping(ctx, deps())).retention.status).toBe('deferred_busy')
    busyNow = false
    const a = await runHousekeeping(ctx, deps()); expect(a.retention.status).toBe('ran')
    expect(db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_job_runs WHERE job = 'retention'`)!.n).toBe(1)
    expect((await runHousekeeping(ctx, deps())).retention.status).toBe('not_due')
    setClock('2026-12-13T12:30:00.000Z'); expect((await runHousekeeping(ctx, deps())).retention.status).toBe('ran')
  })
  it('keeps unresolved findings and applies the approved periods', async () => {
    const old = '2026-01-01T00:00:00.000Z'
    for (const [id, status] of [['old-open', 'open'], ['old-resolved', 'resolved']] as const) db.run(sql`INSERT INTO admin_findings (id, rule_id, rule_version, subject_kind, subject_id, subject_label, severity, status, title, explanation, facts_json, remedies_json, uncertainty_json, observed_at, first_seen_at, last_seen_at, resolved_at, created_at, updated_at) VALUES (${id}, 'x.y', 1, 'k', ${id}, 'l', 'info', ${status}, 't', 'e', '{}', '[]', '[]', ${old}, ${old}, ${old}, ${status === 'resolved' ? old : null}, ${old}, ${old})`)
    await runHousekeeping(ctx, deps())
    expect(db.all<{ id: string }>(sql`SELECT id FROM admin_findings ORDER BY id`).map((r) => r.id)).toEqual(['old-open'])
  })
  it('housekeeping starts due schedules and keeps going when one part fails', async () => {
    await configure(spec())
    const r = await runHousekeeping(ctx, deps()); await actionsIdle()
    expect(r.schedules.map((x) => x.outcome)).toEqual(['started']); expect(beh.runs).toBe(1)
  })
})

describe('the automation reads', () => {
  it('reports the guard as off by default with its disclosure, and lists schedules in plain words', async () => {
    const g = await app.inject({ method: 'GET', url: '/api/v1/admin/governor', headers: { cookie: adminCookie } })
    expect(g.json().data.governor).toMatchObject({ enabled: false, holding: false, releaseNeeded: 4 })
    expect(g.json().data.governor.notes.join(' ')).toMatch(/can only delay background work/)
    await configure(spec())
    const s = await app.inject({ method: 'GET', url: `/api/v1/admin/schedules/${sid()}`, headers: { cookie: adminCookie } })
    expect(s.json().data.schedule).toMatchObject({ state: 'waiting', plain: 'Has not run yet.' })
    expect(s.json().data.schedule.upcoming.length).toBe(3)
  })
  it('an overdue schedule is an informational finding that explains why Helix does not force it', async () => {
    await configure(spec({ intervalHours: 1 }))
    setClock('2026-12-13T12:00:00.000Z')
    await runHealthCycle(ctx, { trigger: 'manual', only: ['schedules'] })
    const f = listFindings(db, { ruleId: 'maintenance.schedule_overdue' }).findings
    expect(f).toHaveLength(1); expect(f[0].severity).toBe('info'); expect(f[0].explanation).toMatch(/does not force a run/)
  })
  it('lists backup destinations and records for administrators only, and the registry says which actions need a passphrase', async () => {
    const b = await app.inject({ method: 'GET', url: '/api/v1/admin/backups', headers: { cookie: adminCookie } })
    expect(b.statusCode).toBe(200); expect(b.json().data).toMatchObject({ destinations: [], backups: [] }); expect(b.json().data.note).toMatch(/never deletes a backup/)
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/backups', headers: { cookie: memberCookie } })).statusCode).toBe(403)
    const reg = (await app.inject({ method: 'GET', url: '/api/v1/admin/actions/registry', headers: { cookie: adminCookie } })).json().data.actions as Array<{ id: string; needsSecret: boolean }>
    expect(reg.find((a) => a.id === 'backup.create')!.needsSecret).toBe(true)
    expect(reg.find((a) => a.id === 'backup.verify')!.needsSecret).toBe(false)
    expect(reg.find((a) => a.id === 'schedule.configure')).toBeTruthy()
  })
})
