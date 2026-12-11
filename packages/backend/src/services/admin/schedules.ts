import { createHash } from 'crypto'
import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { hashOf, safeText } from './text'
import type { AdminContext, FactValue } from './types'
import { abortActionRun, approvePreview, createPreview, executeApproved, getAction, getActionRow, registerAction, runReadOnly, userIsActiveAdmin, type ActionDef } from './actions'
import { getJobClass } from './jobClasses'
import { recordLedger } from './ledger'
import { validateWindow, AdminSettingsError } from './settings'
import { playbackActive } from './engine'
import { decide, inWindow, liveSignals, type Decision, type QuietHours, type Signals } from '../intel/governor'
import { applyGovernorVeto } from '../intel/governorVeto'
import { activeConversionCount } from '../playback/transcodeSessions'

/**
 * Owner-configured maintenance schedules. There are none by default and nothing creates one on its own.
 *
 * A schedule is created, changed or removed only through the same preview → approve → execute contract as any other
 * maintenance (the action `schedule.configure`), so the owner approves the exact action, exact target, interval, window and
 * budget. Only actions registered as schedulable can be scheduled, and the registry never lets a destructive action be.
 * Disabling a schedule is the one change that needs no approval: stopping is always safe, takes effect at once, and also
 * asks a running scheduled action to stop.
 *
 * Each run: inside the window, not while anyone is playing or converting, not while the optional pressure guard denies,
 * at most once per due slot (idempotency key), through the normal action contract with the schedule's owner as the actor
 * (so an owner who is no longer an administrator stops it), within a runtime budget, verified by the action's own check,
 * and recorded in the action ledger. A schedule whose action or target changed since it was approved is suspended, not run.
 * Three failed or uncertain runs in a row suspend it.
 */
export const MAX_SCHEDULES = 20
export const FAILURES_TO_SUSPEND = 3

export interface ScheduleSpec {
  actionId: string
  target: Record<string, unknown>
  intervalHours: number
  window: QuietHours
  budget: { maxRuntimeSec: number; maxRunsPerWeek: number }
  enabled: boolean
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const int = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi

export const scheduleIdOf = (actionId: string, targetId: string): string => `sch_${createHash('sha256').update(`${actionId}\n${targetId}`).digest('hex').slice(0, 16)}`

export function windowSeconds(w: QuietHours): number { const m = w.endMin > w.startMin ? w.endMin - w.startMin : 1440 - w.startMin + w.endMin; return m * 60 }
/** Seconds left before the window closes (0 outside it). */
export function windowRemainingSec(w: QuietHours, now: Date): number {
  if (!inWindow(w, now)) return 0
  const local = ((now.getUTCHours() * 60 + now.getUTCMinutes() + w.utcOffsetMin) % 1440 + 1440) % 1440
  const left = ((w.endMin - local) % 1440 + 1440) % 1440
  return left * 60 - now.getUTCSeconds()
}
/** The first moment at or after `from` that is inside the window (minute resolution). */
export function nextInWindow(w: QuietHours, from: Date): Date {
  if (inWindow(w, from)) return from
  const start = new Date(Math.floor(from.getTime() / 60_000) * 60_000 + 60_000)
  for (let i = 0; i < 1440; i++) { const t = new Date(start.getTime() + i * 60_000); if (inWindow(w, t)) return t }
  return from
}
/** The next `n` runs the schedule would make from `from`, assuming nothing delays them. */
export function upcomingRuns(spec: Pick<ScheduleSpec, 'window' | 'intervalHours'>, from: Date, n = 3): string[] {
  const out: string[] = []
  let t = from
  for (let i = 0; i < n; i++) { t = nextInWindow(spec.window, t); out.push(t.toISOString()); t = new Date(t.getTime() + spec.intervalHours * 3_600_000) }
  return out
}

export function parseSpec(raw: unknown): { ok: true; spec: ScheduleSpec; targetId: string } | { ok: false; message: string } {
  if (!isObj(raw)) return { ok: false, message: 'The schedule must be an object' }
  for (const k of Object.keys(raw)) if (!['actionId', 'target', 'intervalHours', 'window', 'budget', 'enabled'].includes(k)) return { ok: false, message: `Unknown schedule field: ${k}` }
  if (typeof raw.actionId !== 'string') return { ok: false, message: 'Choose the action to schedule' }
  const def = getAction(raw.actionId)
  if (!def) return { ok: false, message: 'There is no such maintenance action' }
  if (def.class === 'destructive' || !def.schedulable) return { ok: false, message: 'That action can never be scheduled' }
  const t = def.parseTarget(raw.target ?? {})
  if (!t.ok) return { ok: false, message: t.message }
  if (!int(raw.intervalHours, 1, 720)) return { ok: false, message: 'The interval must be a whole number of hours from 1 to 720' }
  let window: QuietHours
  try { const w = validateWindow(raw.window); if (!w) return { ok: false, message: 'A maintenance window is required' }; window = w } catch (e) { return { ok: false, message: e instanceof AdminSettingsError ? e.message : 'Invalid maintenance window' } }
  if (!isObj(raw.budget) || Object.keys(raw.budget).some((k) => !['maxRuntimeSec', 'maxRunsPerWeek'].includes(k))) return { ok: false, message: 'A resource budget is required (maxRuntimeSec, maxRunsPerWeek)' }
  const jc = getJobClass(def.jobClass)!
  if (!int(raw.budget.maxRuntimeSec, 10, jc.maxRuntimeSec)) return { ok: false, message: `The runtime budget must be 10 to ${jc.maxRuntimeSec} seconds for this kind of work` }
  if (!int(raw.budget.maxRunsPerWeek, 1, 28)) return { ok: false, message: 'The runs-per-week budget must be 1 to 28' }
  if (windowSeconds(window) < raw.budget.maxRuntimeSec) return { ok: false, message: 'The maintenance window is shorter than the runtime budget' }
  if (typeof raw.enabled !== 'boolean') return { ok: false, message: 'Say whether the schedule is on or off' }
  return { ok: true, targetId: t.targetId, spec: { actionId: def.id, target: t.target, intervalHours: raw.intervalHours, window, budget: { maxRuntimeSec: raw.budget.maxRuntimeSec, maxRunsPerWeek: raw.budget.maxRunsPerWeek }, enabled: raw.enabled } }
}

/** What the owner approved. A change to the action's version or anything in the spec changes this, and the schedule stops. */
export const qualificationHashOf = (def: { id: string; version: number }, targetId: string, spec: ScheduleSpec): string =>
  hashOf({ action: def.id, version: def.version, targetId, target: spec.target, intervalHours: spec.intervalHours, window: spec.window, budget: spec.budget })

// ---- storage ------------------------------------------------------------------------------------------------------

interface Raw { id: string; action_id: string; target_id: string; target_json: string; interval_hours: number; window_json: string; budget_json: string; enabled: number; created_by: string; created_at: string; updated_at: string; next_run_at: string | null; last_run_at: string | null; last_outcome: string | null; qualification_hash: string }
const jp = <T>(s: string, d: T): T => { try { return JSON.parse(s) as T } catch { return d } }

export type ScheduleState = 'off' | 'waiting' | 'running' | 'suspended'
export interface ScheduleView {
  id: string; actionId: string; actionTitle: string; targetId: string; target: Record<string, unknown>; intervalHours: number; window: QuietHours; budget: ScheduleSpec['budget']
  enabled: boolean; state: ScheduleState; nextRunAt: string | null; lastRunAt: string | null; lastOutcome: string | null; createdBy: string; createdAt: string; updatedAt: string
  upcoming: string[]; recent: Array<{ id: string; status: string; at: string; errorCode: string | null }>; plain: string
}

const OUTCOME_PLAIN: Record<string, string> = {
  'suspended:failures': 'Stopped after three runs in a row did not succeed. Nothing will run until you review it and switch it on again.',
  'suspended:requalify': 'Stopped because the action or its target changed since you approved this schedule. Review and approve it again.',
  'suspended:action_unavailable': 'Stopped because this action can no longer be scheduled.',
  'suspended:owner_not_admin': 'Stopped because the administrator who approved it is no longer an administrator.',
  disabled: 'Switched off by an administrator.',
  'deferred:playback': 'Waiting: someone is playing or converting.',
  'deferred:pressure': 'Waiting: the pressure guard is holding background work.',
  'deferred:busy': 'Waiting: a related maintenance task is still running.',
  'deferred:weekly_budget': 'Waiting: this week\'s run budget is used up.',
  'deferred:memory': 'Waiting: the machine is short of memory.',
  'skipped:nothing_to_do': 'Ran its checks and found nothing to do.',
}
const plainOutcome = (o: string | null): string => o === null ? 'Has not run yet.' : OUTCOME_PLAIN[o] ?? (o.startsWith('blocked:') ? 'The last run was refused by the action\'s own safety check, and nothing was changed.' : o === 'succeeded' ? 'The last run succeeded and was verified.' : o === 'failed' ? 'The last run failed. Nothing was left half-done that Helix knows of.' : o === 'uncertain' ? 'The last run could not be verified.' : o === 'cancelled' ? 'The last run was stopped before it finished.' : o)

function view(db: DrizzleDB, r: Raw, now: Date): ScheduleView {
  const def = getAction(r.action_id)
  const window = jp<QuietHours>(r.window_json, { startMin: 0, endMin: 1, utcOffsetMin: 0 })
  const recent = db.all<{ id: string; status: string; created_at: string; error_code: string | null }>(sql`SELECT id, status, created_at, error_code FROM admin_actions WHERE schedule_id = ${r.id} AND class != 'record' ORDER BY created_at DESC, rowid DESC LIMIT 5`)
  const running = recent.some((x) => x.status === 'executing')
  const state: ScheduleState = running ? 'running' : r.enabled === 1 ? 'waiting' : r.last_outcome?.startsWith('suspended:') ? 'suspended' : 'off'
  return {
    id: r.id, actionId: r.action_id, actionTitle: def?.title ?? r.action_id, targetId: r.target_id, target: jp(r.target_json, {}), intervalHours: r.interval_hours, window, budget: jp(r.budget_json, { maxRuntimeSec: 0, maxRunsPerWeek: 0 }),
    enabled: r.enabled === 1, state, nextRunAt: r.next_run_at, lastRunAt: r.last_run_at, lastOutcome: r.last_outcome, createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at,
    upcoming: r.enabled === 1 ? upcomingRuns({ window, intervalHours: r.interval_hours }, new Date(Math.max(now.getTime(), Date.parse(r.next_run_at ?? '') || 0)), 3) : [],
    recent: recent.map((x) => ({ id: x.id, status: x.status, at: x.created_at, errorCode: x.error_code })), plain: plainOutcome(r.last_outcome),
  }
}
export function listSchedules(db: DrizzleDB, now: Date): ScheduleView[] {
  return db.all<Raw>(sql`SELECT * FROM admin_schedules ORDER BY created_at, id`).map((r) => view(db, r, now))
}
export function getSchedule(db: DrizzleDB, id: string, now: Date): ScheduleView | null {
  const r = db.get<Raw>(sql`SELECT * FROM admin_schedules WHERE id = ${id}`)
  return r ? view(db, r, now) : null
}

// ---- the configuration action -------------------------------------------------------------------------------------

type ConfigTarget = { op: 'save'; spec: ScheduleSpec } | { op: 'remove'; scheduleId: string }
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const tz = (o: number) => `UTC${o >= 0 ? '+' : '-'}${String(Math.floor(Math.abs(o) / 60)).padStart(2, '0')}:${String(Math.abs(o) % 60).padStart(2, '0')}`
export const describeWindow = (w: QuietHours): string => `${hhmm(w.startMin)} to ${hhmm(w.endMin)} (${tz(w.utcOffsetMin)})`

const configure: ActionDef<Record<string, unknown>> = {
  id: 'schedule.configure', version: 1, title: 'Create, change or remove a maintenance schedule', class: 'maintenance', schedulable: false, jobClass: 'admin.config', touches: ['home.database'], lockGroup: 'schedules',
  parseTarget(raw) {
    if (!isObj(raw)) return { ok: false, message: 'Invalid schedule request' }
    if (raw.op === 'remove') {
      if (typeof raw.scheduleId !== 'string' || !/^sch_[0-9a-f]{16}$/.test(raw.scheduleId) || Object.keys(raw).length !== 2) return { ok: false, message: 'Invalid schedule request' }
      return { ok: true, targetId: raw.scheduleId, target: { op: 'remove', scheduleId: raw.scheduleId } }
    }
    if (raw.op !== 'save' || Object.keys(raw).length !== 2) return { ok: false, message: 'Invalid schedule request' }
    const p = parseSpec(raw.spec)
    if (!p.ok) return p
    return { ok: true, targetId: scheduleIdOf(p.spec.actionId, p.targetId), target: { op: 'save', spec: p.spec } as never }
  },
  preview(ctx, t) {
    const tt = t as unknown as ConfigTarget
    const now = ctx.now()
    if (tt.op === 'remove') {
      const cur = getSchedule(ctx.db, tt.scheduleId, now)
      if (!cur) return { refuse: { code: 'not_found', message: 'There is no such schedule.' } }
      return { effects: [`Remove the schedule "${cur.actionTitle}" (every ${cur.intervalHours} hours, ${describeWindow(cur.window)})`], sideEffects: ['A run already in progress is not stopped by this; disable the schedule first to stop it', 'Past runs stay in the action ledger'], resourceCost: 'None', recovery: ['Create the schedule again'], irreversible: false, fingerprint: hashOf({ id: cur.id, enabled: cur.enabled, updated: cur.updatedAt }), affected: [{ schedule: cur.id, action: cur.actionTitle }], affectedCount: 1 }
    }
    const s = tt.spec
    const def = getAction(s.actionId)
    if (!def || !def.schedulable || def.class === 'destructive') return { refuse: { code: 'not_schedulable', message: 'That action can never be scheduled.' } }
    const id = scheduleIdOf(s.actionId, def.parseTarget(s.target).ok ? (def.parseTarget(s.target) as { targetId: string }).targetId : '')
    const existing = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_schedules WHERE id != ${id}`)?.n ?? 0
    if (existing >= MAX_SCHEDULES) return { refuse: { code: 'too_many_schedules', message: `At most ${MAX_SCHEDULES} schedules are allowed.` } }
    const cur = ctx.db.get<Raw>(sql`SELECT * FROM admin_schedules WHERE id = ${id}`)
    return {
      effects: [`${cur ? 'Replace' : 'Create'} a schedule: "${def.title}", every ${s.intervalHours} hours, only between ${describeWindow(s.window)}`, s.enabled ? 'The schedule will be ON after you approve this' : 'The schedule will be saved OFF'],
      sideEffects: [
        'Runs happen only inside that window, never while someone is playing or converting, and not while the pressure guard (if you switched it on) is holding background work',
        'Each run goes through the same checks as a manual one and is recorded in the action ledger with its verified result',
        `Each run is stopped after ${s.budget.maxRuntimeSec} seconds, and at most ${s.budget.maxRunsPerWeek} run${s.budget.maxRunsPerWeek === 1 ? '' : 's'} a week are made`,
        'Three failed or unverified runs in a row switch the schedule off by itself',
        'You can switch it off at any time; that needs no approval and takes effect at once',
      ],
      resourceCost: `At most ${s.budget.maxRuntimeSec} seconds per run`, recovery: ['Switch the schedule off, or remove it'], irreversible: false,
      fingerprint: hashOf({ id, actionVersion: def.version, current: cur?.qualification_hash ?? null }),
      affected: [{ schedule: id, action: def.title, target: safeText(JSON.stringify(s.target), 200), everyHours: s.intervalHours, window: describeWindow(s.window), maxRuntimeSec: s.budget.maxRuntimeSec, maxRunsPerWeek: s.budget.maxRunsPerWeek, on: s.enabled }],
      affectedCount: 1, info: { nextRuns: upcomingRuns(s, now, 3).join(', '), replacing: !!cur },
    }
  },
  async run(ctx, t, h): Promise<Record<string, FactValue>> {
    const tt = t as unknown as ConfigTarget
    const at = ctx.now()
    if (tt.op === 'remove') { ctx.db.run(sql`DELETE FROM admin_schedules WHERE id = ${tt.scheduleId}`); return { removed: tt.scheduleId } }
    const s = tt.spec
    const def = getAction(s.actionId)!
    const targetId = (def.parseTarget(s.target) as { targetId: string }).targetId
    const id = scheduleIdOf(s.actionId, targetId)
    const q = qualificationHashOf(def, targetId, s)
    const next = s.enabled ? nextInWindow(s.window, at).toISOString() : null
    const iso = at.toISOString()
    ctx.db.run(sql`INSERT INTO admin_schedules (id, action_id, target_id, target_json, interval_hours, window_json, budget_json, enabled, created_by, created_at, updated_at, next_run_at, last_outcome, qualification_hash)
      VALUES (${id}, ${s.actionId}, ${targetId}, ${JSON.stringify(s.target)}, ${s.intervalHours}, ${JSON.stringify(s.window)}, ${JSON.stringify(s.budget)}, ${s.enabled ? 1 : 0}, ${h.actorUserId ?? ''}, ${iso}, ${iso}, ${next}, NULL, ${q})
      ON CONFLICT(id) DO UPDATE SET interval_hours = excluded.interval_hours, window_json = excluded.window_json, budget_json = excluded.budget_json, enabled = excluded.enabled, created_by = excluded.created_by, updated_at = excluded.updated_at, next_run_at = excluded.next_run_at, last_outcome = NULL, qualification_hash = excluded.qualification_hash`)
    return { scheduleId: id, enabled: s.enabled }
  },
  async verify(ctx, t, o) {
    const tt = t as unknown as ConfigTarget
    const id = String(o.scheduleId ?? o.removed ?? '')
    const row = ctx.db.get<Raw>(sql`SELECT * FROM admin_schedules WHERE id = ${id}`)
    if (tt.op === 'remove') return { ok: !row, detail: { present: !!row } }
    const def = getAction(tt.spec.actionId)!
    const targetId = (def.parseTarget(tt.spec.target) as { targetId: string }).targetId
    return { ok: !!row && row.qualification_hash === qualificationHashOf(def, targetId, tt.spec) && (row.enabled === 1) === tt.spec.enabled, detail: { present: !!row } }
  },
  async recover(ctx, t) {
    const tt = t as unknown as ConfigTarget
    const o: Record<string, FactValue> = tt.op === 'remove' ? { removed: tt.scheduleId } : { scheduleId: scheduleIdOf(tt.spec.actionId, (getAction(tt.spec.actionId)!.parseTarget(tt.spec.target) as { targetId: string }).targetId) }
    return (await configure.verify(ctx, t, o)).ok ? 'applied' : 'not_applied'
  },
}
export function registerScheduleActions(): void { registerAction(configure) }

// ---- stopping, suspending, reconciling ------------------------------------------------------------------------------

function suspend(ctx: AdminContext, id: string, reason: string, actor: string | null = null): void {
  const at = ctx.now()
  ctx.db.run(sql`UPDATE admin_schedules SET enabled = 0, next_run_at = NULL, last_outcome = ${`suspended:${reason}`}, updated_at = ${at.toISOString()} WHERE id = ${id}`)
  recordLedger(ctx.db, 'schedule.suspended', actor, id, { reason }, at, 'failed', 'system')
}

/** Immediate and approval-free: stopping is always safe. Also asks a running scheduled action to stop. */
export function disableSchedule(ctx: AdminContext, actor: { userId: string }, id: string): { ok: true; stoppedRuns: number } | { ok: false; code: 'not_found' | 'not_admin' } {
  if (!userIsActiveAdmin(ctx.db, actor.userId)) return { ok: false, code: 'not_admin' }
  const r = ctx.db.get<Raw>(sql`SELECT * FROM admin_schedules WHERE id = ${id}`)
  if (!r) return { ok: false, code: 'not_found' }
  const at = ctx.now()
  ctx.db.run(sql`UPDATE admin_schedules SET enabled = 0, next_run_at = NULL, last_outcome = 'disabled', updated_at = ${at.toISOString()} WHERE id = ${id}`)
  let stopped = 0
  for (const x of ctx.db.all<{ id: string }>(sql`SELECT id FROM admin_actions WHERE schedule_id = ${id} AND status = 'executing'`)) if (abortActionRun(x.id)) stopped++
  recordLedger(ctx.db, 'schedule.disabled', actor.userId, id, { stoppedRuns: stopped }, at)
  return { ok: true, stoppedRuns: stopped }
}

const BAD = new Set(['failed', 'uncertain'])
/** Copies the verified outcome of the latest run onto the schedule, and suspends it after repeated failures. */
export function reconcileSchedules(ctx: AdminContext): void {
  for (const r of ctx.db.all<Raw>(sql`SELECT * FROM admin_schedules`)) {
    const rows = ctx.db.all<{ status: string }>(sql`SELECT status FROM admin_actions WHERE schedule_id = ${r.id} AND class != 'record' ORDER BY created_at DESC, rowid DESC LIMIT ${FAILURES_TO_SUSPEND}`)
    const latest = rows[0]?.status
    // `running` is only ever replaced by what the run actually ended as.
    if (r.last_outcome === 'running' && latest && latest !== 'executing' && latest !== 'previewed') ctx.db.run(sql`UPDATE admin_schedules SET last_outcome = ${latest} WHERE id = ${r.id} AND last_outcome = 'running'`)
    if (r.enabled === 1 && rows.length >= FAILURES_TO_SUSPEND && rows.every((x) => BAD.has(x.status))) suspend(ctx, r.id, 'failures')
  }
}

// ---- running due schedules ----------------------------------------------------------------------------------------

export interface TickDeps {
  busy?: () => boolean
  signals?: () => Signals
  /** Test seam: replace the whole veto check. Returns true when background work may start. */
  allowStart?: (jobClass: string) => { allowed: boolean; reason: string }
}
export interface TickResult { id: string; outcome: string; actionRowId?: string }

const setOutcome = (db: DrizzleDB, id: string, outcome: string) => db.run(sql`UPDATE admin_schedules SET last_outcome = ${outcome} WHERE id = ${id} AND coalesce(last_outcome, '') != ${outcome}`)

function startAllowed(ctx: AdminContext, jobClassId: string, deps: TickDeps): { allowed: boolean; reason: string } {
  if (deps.allowStart) return deps.allowStart(jobClassId)
  const jc = getJobClass(jobClassId as never)!
  const sig = deps.signals ? deps.signals() : liveSignals(activeConversionCount())
  // Baseline for background maintenance: the memory floor holds under every policy. Playback is checked separately by the caller.
  const base: Decision = decide({ profile: 'low', indexingWindow: null, pauseWhenBusy: false }, sig)
  if (!base.allowed) return { allowed: false, reason: base.reason }
  if (!jc.vetoable) return { allowed: true, reason: 'ok' }
  const d = applyGovernorVeto(ctx.db, base, sig)
  return { allowed: d.allowed, reason: d.reason }
}

export async function runDueSchedules(ctx: AdminContext, deps: TickDeps = {}): Promise<TickResult[]> {
  const out: TickResult[] = []
  reconcileSchedules(ctx)
  const now = ctx.now()
  const due = ctx.db.all<Raw>(sql`SELECT * FROM admin_schedules WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ${now.toISOString()} ORDER BY next_run_at, id LIMIT 5`)
  for (const r of due) {
    const def = getAction(r.action_id)
    const spec = { target: jp<Record<string, unknown>>(r.target_json, {}), intervalHours: r.interval_hours, window: jp<QuietHours>(r.window_json, { startMin: 0, endMin: 1, utcOffsetMin: 0 }), budget: jp<ScheduleSpec['budget']>(r.budget_json, { maxRuntimeSec: 0, maxRunsPerWeek: 0 }) }
    if (!def || !def.schedulable || def.class === 'destructive') { suspend(ctx, r.id, 'action_unavailable'); out.push({ id: r.id, outcome: 'suspended:action_unavailable' }); continue }
    if (qualificationHashOf(def, r.target_id, { ...spec, actionId: r.action_id, enabled: true }) !== r.qualification_hash) { suspend(ctx, r.id, 'requalify'); out.push({ id: r.id, outcome: 'suspended:requalify' }); continue }
    if (!userIsActiveAdmin(ctx.db, r.created_by)) { suspend(ctx, r.id, 'owner_not_admin'); out.push({ id: r.id, outcome: 'suspended:owner_not_admin' }); continue }
    if (!inWindow(spec.window, now)) { out.push({ id: r.id, outcome: 'outside_window' }); continue }

    const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString()
    const ran = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_actions WHERE schedule_id = ${r.id} AND class != 'record' AND created_at >= ${weekAgo}`)?.n ?? 0
    if (ran >= spec.budget.maxRunsPerWeek) { setOutcome(ctx.db, r.id, 'deferred:weekly_budget'); out.push({ id: r.id, outcome: 'deferred:weekly_budget' }); continue }
    const jc = getJobClass(def.jobClass)!
    if (jc.yieldsToPlayback && (deps.busy ? deps.busy() : ctx.busy ? ctx.busy() : playbackActive(ctx))) { setOutcome(ctx.db, r.id, 'deferred:playback'); out.push({ id: r.id, outcome: 'deferred:playback' }); continue }
    const gate = startAllowed(ctx, def.jobClass, deps)
    if (!gate.allowed) { const o = gate.reason === 'memory' ? 'deferred:memory' : gate.reason === 'playback' ? 'deferred:playback' : 'deferred:pressure'; setOutcome(ctx.db, r.id, o); out.push({ id: r.id, outcome: o }); continue }

    // Claim this slot atomically BEFORE running: a crash or a second tick can never run the same slot twice.
    const nextDue = new Date(now.getTime() + spec.intervalHours * 3_600_000).toISOString()
    const claimed = ctx.db.run(sql`UPDATE admin_schedules SET next_run_at = ${nextDue}, last_run_at = ${now.toISOString()} WHERE id = ${r.id} AND next_run_at = ${r.next_run_at}`)
    if (Number(claimed.changes) !== 1) { out.push({ id: r.id, outcome: 'already_claimed' }); continue }
    const key = `sched:${r.id}:${r.next_run_at}`
    if (ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_actions WHERE idempotency_key = ${key}`)?.n) { out.push({ id: r.id, outcome: 'already_ran' }); continue }

    const actor = { userId: r.created_by }
    const budgetMs = Math.min(spec.budget.maxRuntimeSec, jc.maxRuntimeSec, Math.max(10, windowRemainingSec(spec.window, now))) * 1000
    const watch = (rowId: string) => { const t = setTimeout(() => { abortActionRun(rowId) }, budgetMs); t.unref?.() }

    if (def.class === 'read_only') {
      const run = await runReadOnly(ctx, actor, def.id, spec.target, 'schedule', r.id)
      if (!run.ok) { const o = run.code === 'busy' ? 'deferred:busy' : `blocked:${run.code}`; setOutcome(ctx.db, r.id, o); out.push({ id: r.id, outcome: o }); continue }
      ctx.db.run(sql`UPDATE admin_actions SET idempotency_key = ${key} WHERE id = ${run.row.id} AND idempotency_key IS NULL`)
      watch(run.row.id); out.push({ id: r.id, outcome: 'started', actionRowId: run.row.id }); setOutcome(ctx.db, r.id, 'running'); continue
    }
    const pv = await createPreview(ctx, actor, def.id, spec.target, { origin: 'schedule', scheduleId: r.id })
    if (!pv.ok) {
      const nothing = pv.reason === 'nothing_to_do'
      const o = nothing ? 'skipped:nothing_to_do' : `blocked:${pv.reason ?? pv.code}`
      setOutcome(ctx.db, r.id, o)
      recordLedger(ctx.db, 'schedule.run_skipped', r.created_by, r.id, { reason: pv.reason ?? pv.code }, now, nothing ? 'succeeded' : 'failed', 'schedule')
      out.push({ id: r.id, outcome: o }); continue
    }
    if (pv.preview.irreversible) {
      ctx.db.run(sql`UPDATE admin_actions SET status = 'rejected', error_code = 'irreversible_not_schedulable', finished_at = ${now.toISOString()} WHERE id = ${pv.previewId}`)
      setOutcome(ctx.db, r.id, 'blocked:irreversible'); out.push({ id: r.id, outcome: 'blocked:irreversible' }); continue
    }
    const who = { userId: r.created_by, contextRef: `schedule:${r.id}` }
    const ap = approvePreview(ctx, who, pv.previewId)
    if (!ap.ok) { setOutcome(ctx.db, r.id, `blocked:${ap.code}`); out.push({ id: r.id, outcome: `blocked:${ap.code}` }); continue }
    const ex = await executeApproved(ctx, who, pv.previewId, ap.approvalId, ap.token, { idempotencyKey: key })
    if (!ex.ok) { const o = ex.code === 'busy' ? 'deferred:busy' : `blocked:${ex.code}`; setOutcome(ctx.db, r.id, o); out.push({ id: r.id, outcome: o }); continue }
    if (ex.started) watch(pv.previewId)
    setOutcome(ctx.db, r.id, 'running')
    out.push({ id: r.id, outcome: ex.started ? 'started' : 'replayed', actionRowId: pv.previewId })
  }
  return out
}

/** Facts for the schedules probe. */
export function scheduleFacts(db: DrizzleDB, now: Date): Record<string, FactValue>[] {
  return listSchedules(db, now).map((s) => ({ id: s.id, action: s.actionId, title: s.actionTitle, state: s.state, enabled: s.enabled, outcome: s.lastOutcome, nextRunAt: s.nextRunAt, lastRunAt: s.lastRunAt, everyHours: s.intervalHours }))
}

export { getActionRow }
