import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto'
import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { boundJson, hashOf, safeText } from './text'
import type { AdminContext, FactValue } from './types'
import { getJobClass, type JobClassId } from './jobClasses'
import { getDataClass } from './dataClasses'

/**
 * The maintenance authorization contract.
 *
 *   preview   read-only: exactly what would be touched, what changes, side effects, cost, recovery, reversibility.
 *             The preview is hashed; the hash covers the target AND a fingerprint of the state that matters.
 *   approve   an administrator approves THAT hash. The approval is bound to the administrator, the authorization context
 *             (their session), the action, the preview hash, the target and its fingerprint, and it expires. Single use.
 *   execute   everything is re-checked immediately before any write: the approval, the administrator, the session, and the
 *             preview recomputed from the live target. Any difference → refused as stale. The intent is committed to the
 *             ledger BEFORE the write. The outcome is whatever verification can confirm: succeeded, failed or uncertain.
 *
 * Nothing here reports success because something was queued. Anything that cannot be verified fails closed.
 */
export type ActionClass = 'read_only' | 'maintenance' | 'destructive'
export type ActionStatus = 'previewed' | 'executing' | 'succeeded' | 'failed' | 'uncertain' | 'expired' | 'rejected' | 'cancelled'
export const TERMINAL: ActionStatus[] = ['succeeded', 'failed', 'uncertain', 'expired', 'rejected', 'cancelled']

export const PREVIEW_TTL_MS = 15 * 60_000
export const APPROVAL_TTL_MS = 5 * 60_000
const MAX_OPEN_PREVIEWS = 200

export interface PreviewBody {
  effects: string[]
  sideEffects: string[]
  resourceCost: string
  recovery: string[]
  irreversible: boolean
  /** Hash of the state of the target that the action depends on. A change between preview and execution invalidates the approval. */
  fingerprint: string
  /** The exact affected targets (bounded display list) and how many there are in all. */
  affected: Array<Record<string, FactValue>>
  affectedCount: number
  /** Volatile figures for display only (sizes, counts that drift). NOT part of the preview hash, so they can never make an approval stale. */
  info?: Record<string, FactValue>
}
export type PreviewResult = PreviewBody | { refuse: { code: string; message: string } }

export class NotApplied extends Error { constructor(readonly code: string) { super(code) } }

export interface RunHandle {
  signal: AbortSignal
  /** A secret supplied with the execute request (never stored, never logged). */
  secret?: string
  /** The preview the administrator approved. A run that recomputes its work must find the same fingerprint, or refuse. */
  approved: PreviewBody
  /** The administrator who approved this run (null for a read-only run that needed no approval). */
  actorUserId: string | null
  /** The action record this run belongs to. */
  actionRowId: string
}

export interface ActionDef<T = Record<string, unknown>> {
  id: string
  version: number
  title: string
  class: ActionClass
  /** May the owner ever configure this to run on a schedule? Destructive actions and anything touching credentials: never. */
  schedulable: boolean
  /** The named job class this action runs as (jobClasses.ts): how it yields, how many may run, whether the governor may veto it. */
  jobClass: JobClassId
  /** Data classes (dataClasses.ts) the action can change. Authoritative data may only be touched by a non-read-only action that says so. */
  touches?: string[]
  /** Destructive actions need this phrase typed back exactly. */
  confirmPhrase?: string
  /** The execute request must carry a secret (a backup passphrase). It is held in memory for the run and never stored or logged. */
  needsSecret?: boolean
  /** Checked BEFORE the approval is consumed, so a weak or malformed secret costs the administrator nothing. Returns a message when unacceptable. */
  validateSecret?(secret: string): string | null
  /** Serialises actions that must not overlap (default: the action id). */
  lockGroup?: string
  parseTarget(raw: unknown): { ok: true; targetId: string; target: T } | { ok: false; message: string }
  preview(ctx: AdminContext, target: T): PreviewResult | Promise<PreviewResult>
  run(ctx: AdminContext, target: T, h: RunHandle): Promise<Record<string, FactValue>>
  /** Reads the world to confirm the effect. It never trusts what run returned. */
  verify(ctx: AdminContext, target: T, outcome: Record<string, FactValue>): Promise<{ ok: boolean; detail: Record<string, FactValue> }>
  /** After a crash: did the interrupted run take effect? Absent or `unknown` → recorded as uncertain, never re-run. */
  recover?(ctx: AdminContext, target: T, rowId: string): Promise<'applied' | 'not_applied' | 'unknown'>
  cancel?(ctx: AdminContext, target: T): boolean
}

const registry = new Map<string, ActionDef<never>>()
let actionsSealed = false
/** After start-up the action registry is closed: nothing can add an action type at run time. */
export function sealActionRegistry(): void { actionsSealed = true }
export const actionRegistrySealed = (): boolean => actionsSealed
/** Test hook only. It refuses to work outside the test environment. */
export function unsealActionRegistryForTest(): void { if (process.env.NODE_ENV !== 'test') throw new Error('test only'); actionsSealed = false }
export const ACTION_ID_PATTERN = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/
export function registerAction<T>(def: ActionDef<T>): void {
  if (actionsSealed) throw new Error(`action registry is sealed: cannot register ${def.id}`)
  if (!ACTION_ID_PATTERN.test(def.id)) throw new Error(`bad action id ${def.id}`)
  if (!Number.isInteger(def.version) || def.version < 1) throw new Error(`bad action version ${def.id}`)
  if (!getJobClass(def.jobClass)) throw new Error(`action ${def.id} names unknown job class ${String(def.jobClass)}`)
  for (const c of def.touches ?? []) if (!getDataClass(c)) throw new Error(`action ${def.id} names unknown data class ${c}`)
  if (def.class === 'read_only' && (def.touches ?? []).length > 0) throw new Error(`read-only action ${def.id} cannot declare data it changes`)
  if (registry.has(def.id)) throw new Error(`duplicate action ${def.id}`)
  if (def.class === 'destructive' && (def.schedulable || !def.confirmPhrase)) throw new Error(`destructive action ${def.id} must be unschedulable and need a typed confirmation`)
  registry.set(def.id, def as unknown as ActionDef<never>)
}
export const getAction = (id: string): ActionDef<Record<string, unknown>> | undefined => registry.get(id) as unknown as ActionDef<Record<string, unknown>> | undefined
export const listActions = (): Array<{ id: string; version: number; title: string; class: ActionClass; jobClass: JobClassId; schedulable: boolean; confirmPhrase: string | null; needsSecret: boolean; touches: string[] }> =>
  [...registry.values()].map((d) => ({ id: d.id, version: d.version, title: d.title, class: d.class, jobClass: d.jobClass, schedulable: d.schedulable, confirmPhrase: d.confirmPhrase ?? null, needsSecret: !!d.needsSecret, touches: d.touches ?? [] })).sort((a, b) => a.id.localeCompare(b.id))

// ---- rows ---------------------------------------------------------------------------------------------------------

export interface ActionRow {
  id: string; actionId: string; class: string; status: ActionStatus; origin: string; actorUserId: string | null; findingId: string | null; scheduleId: string | null
  targetId: string; target: Record<string, unknown>; preview: PreviewBody | Record<string, never>; previewHash: string; previewExpiresAt: string
  approvalId: string | null; intentAt: string | null; startedAt: string | null; finishedAt: string | null
  outcome: Record<string, unknown> | null; verification: Record<string, unknown> | null; errorCode: string | null; createdAt: string
}
interface RawAction {
  id: string; action_id: string; class: string; status: ActionStatus; origin: string; actor_user_id: string | null; finding_id: string | null; schedule_id: string | null
  target_id: string; target_json: string; preview_json: string; preview_hash: string; preview_expires_at: string; approval_id: string | null
  intent_at: string | null; started_at: string | null; finished_at: string | null; outcome_json: string | null; verification_json: string | null; error_code: string | null; created_at: string
  target_fingerprint: string
}
const jp = <T>(s: string | null, d: T): T => { if (!s) return d; try { return JSON.parse(s) as T } catch { return d } }
const toRow = (r: RawAction): ActionRow => ({
  id: r.id, actionId: r.action_id, class: r.class, status: r.status, origin: r.origin, actorUserId: r.actor_user_id, findingId: r.finding_id, scheduleId: r.schedule_id,
  targetId: r.target_id, target: jp(r.target_json, {}), preview: jp(r.preview_json, {}), previewHash: r.preview_hash, previewExpiresAt: r.preview_expires_at,
  approvalId: r.approval_id, intentAt: r.intent_at, startedAt: r.started_at, finishedAt: r.finished_at, outcome: jp(r.outcome_json, null), verification: jp(r.verification_json, null), errorCode: r.error_code, createdAt: r.created_at,
})
export function getActionRow(db: DrizzleDB, id: string): ActionRow | null {
  const r = db.get<RawAction>(sql`SELECT * FROM admin_actions WHERE id = ${id}`)
  return r ? toRow(r) : null
}
export function listActionRows(db: DrizzleDB, q: { status?: string; actionId?: string; limit?: number } = {}): ActionRow[] {
  const where = [sql`class != 'record'`]
  if (q.status) where.push(sql`status = ${q.status}`)
  if (q.actionId) where.push(sql`action_id = ${q.actionId}`)
  return db.all<RawAction>(sql`SELECT * FROM admin_actions WHERE ${sql.join(where, sql` AND `)} ORDER BY created_at DESC, rowid DESC LIMIT ${Math.max(1, Math.min(q.limit ?? 50, 200))}`).map(toRow)
}

export function userIsActiveAdmin(db: DrizzleDB, userId: string): boolean {
  const u = db.get<{ role: string; disabled: number }>(sql`SELECT role, disabled FROM users WHERE id = ${userId}`)
  return !!u && u.role === 'admin' && u.disabled === 0
}

export const previewHashOf = (def: { id: string; version: number }, targetId: string, target: unknown, p: PreviewBody): string =>
  hashOf({ action: def.id, version: def.version, targetId, target, fingerprint: p.fingerprint, effects: p.effects, sideEffects: p.sideEffects, irreversible: p.irreversible, affected: p.affected, affectedCount: p.affectedCount })

const sha = (s: string) => createHash('sha256').update(s).digest('hex')

// ---- preview ------------------------------------------------------------------------------------------------------

export type PreviewOutcome =
  | { ok: true; previewId: string; actionId: string; class: ActionClass; targetId: string; preview: PreviewBody; previewHash: string; expiresAt: string; confirmPhrase: string | null }
  | { ok: false; code: 'unknown_action' | 'invalid_target' | 'refused' | 'too_many_previews' | 'not_admin'; message: string; /** For `refused`: the action's own reason code, a fixed enum such as `storage_missing`. */ reason?: string }

export function expireStale(db: DrizzleDB, now: Date): number {
  const at = now.toISOString()
  const r = db.run(sql`UPDATE admin_actions SET status = 'expired', finished_at = ${at} WHERE status = 'previewed' AND preview_expires_at < ${at}`)
  return Number(r.changes)
}

export async function createPreview(ctx: AdminContext, actor: { userId: string } | null, actionId: string, rawTarget: unknown, opts: { origin?: 'manual' | 'schedule'; findingId?: string | null; scheduleId?: string | null } = {}): Promise<PreviewOutcome> {
  const def = getAction(actionId)
  if (!def) return { ok: false, code: 'unknown_action', message: 'There is no such maintenance action' }
  if (actor && !userIsActiveAdmin(ctx.db, actor.userId)) return { ok: false, code: 'not_admin', message: 'Administrator access required' }
  const t = def.parseTarget(rawTarget)
  if (!t.ok) return { ok: false, code: 'invalid_target', message: t.message }
  const now = ctx.now()
  expireStale(ctx.db, now)
  if ((ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_actions WHERE status = 'previewed'`)?.n ?? 0) >= MAX_OPEN_PREVIEWS) return { ok: false, code: 'too_many_previews', message: 'Too many open previews; wait for some to expire' }
  const p = await def.preview(ctx, t.target)
  if ('refuse' in p) return { ok: false, code: 'refused', reason: safeText(p.refuse.code, 60), message: safeText(p.refuse.message, 300) }
  const previewHash = previewHashOf(def, t.targetId, t.target, p)
  const id = randomUUID()
  const at = now.toISOString(), expires = new Date(now.getTime() + PREVIEW_TTL_MS).toISOString()
  ctx.db.run(sql`INSERT INTO admin_actions (id, action_id, class, status, origin, actor_user_id, schedule_id, finding_id, target_id, target_json, target_fingerprint, preview_json, preview_hash, preview_expires_at, created_at)
    VALUES (${id}, ${def.id}, ${def.class}, 'previewed', ${opts.origin ?? 'manual'}, ${actor?.userId ?? null}, ${opts.scheduleId ?? null}, ${opts.findingId ?? null}, ${t.targetId}, ${boundJson(t.target, 4000)}, ${p.fingerprint}, ${boundJson(p, 16_000)}, ${previewHash}, ${expires}, ${at})`)
  return { ok: true, previewId: id, actionId: def.id, class: def.class, targetId: t.targetId, preview: p, previewHash, expiresAt: expires, confirmPhrase: def.confirmPhrase ?? null }
}

// ---- approval -----------------------------------------------------------------------------------------------------

export interface Approver { userId: string; /** Session or device-session id the approval is made from. */ contextRef: string }
export type ApproveOutcome = { ok: true; approvalId: string; token: string; expiresAt: string } | { ok: false; code: 'not_found' | 'not_admin' | 'not_previewed' | 'expired' | 'confirmation_required' | 'different_administrator' | 'read_only' }

export function approvePreview(ctx: AdminContext, who: Approver, previewId: string, confirm?: string): ApproveOutcome {
  const row = ctx.db.get<RawAction>(sql`SELECT * FROM admin_actions WHERE id = ${previewId}`)
  if (!row) return { ok: false, code: 'not_found' }
  const def = getAction(row.action_id)
  if (!def) return { ok: false, code: 'not_found' }
  if (!userIsActiveAdmin(ctx.db, who.userId)) return { ok: false, code: 'not_admin' }
  if (row.actor_user_id && row.actor_user_id !== who.userId) return { ok: false, code: 'different_administrator' }
  if (def.class === 'read_only') return { ok: false, code: 'read_only' }
  const now = ctx.now()
  if (row.status !== 'previewed') return { ok: false, code: 'not_previewed' }
  if (row.preview_expires_at < now.toISOString()) { ctx.db.run(sql`UPDATE admin_actions SET status = 'expired', finished_at = ${now.toISOString()} WHERE id = ${previewId} AND status = 'previewed'`); return { ok: false, code: 'expired' } }
  if (def.confirmPhrase && confirm !== def.confirmPhrase) return { ok: false, code: 'confirmation_required' }
  const at = now.toISOString()
  // A newer approval supersedes older unused ones for the same preview.
  ctx.db.run(sql`UPDATE admin_approvals SET invalidated_at = ${at}, invalidated_reason = 'superseded' WHERE preview_id = ${previewId} AND used_at IS NULL AND invalidated_at IS NULL`)
  const token = randomBytes(32).toString('base64url')
  const id = randomUUID()
  const expires = new Date(Math.min(now.getTime() + APPROVAL_TTL_MS, Date.parse(row.preview_expires_at))).toISOString()
  ctx.db.run(sql`INSERT INTO admin_approvals (id, preview_id, user_id, context_ref, action_id, preview_hash, target_id, target_fingerprint, token_hash, created_at, expires_at)
    VALUES (${id}, ${previewId}, ${who.userId}, ${who.contextRef}, ${row.action_id}, ${row.preview_hash}, ${row.target_id}, ${row.target_fingerprint}, ${sha(token)}, ${at}, ${expires})`)
  return { ok: true, approvalId: id, token, expiresAt: expires }
}

// ---- execution ----------------------------------------------------------------------------------------------------

export type ExecuteOutcome =
  | { ok: true; started: true; replayed: false; row: ActionRow }
  | { ok: true; started: false; replayed: true; row: ActionRow }
  | { ok: false; code: 'not_found' | 'not_admin' | 'invalid_approval' | 'approval_expired' | 'wrong_context' | 'stale_approval' | 'busy' | 'secret_required' | 'secret_invalid'; message: string; row?: ActionRow }

interface ApprovalRow { id: string; preview_id: string; user_id: string; context_ref: string; action_id: string; preview_hash: string; target_id: string; target_fingerprint: string; token_hash: string; expires_at: string; used_at: string | null; invalidated_at: string | null }

const locks = new Set<string>()
const inflight = new Map<string, { done: Promise<void>; abort: AbortController }>()
/** Resolves when no maintenance action is running (tests and orderly shutdown). */
export async function actionsIdle(): Promise<void> { while (inflight.size) await Promise.allSettled([...inflight.values()].map((v) => v.done)) }
export function abortAllActions(): void { for (const v of inflight.values()) v.abort.abort() }
/** Asks one running action to stop at its next safe point (a run budget, or the owner disabling its schedule). */
export function abortActionRun(rowId: string): boolean { const v = inflight.get(rowId); if (!v) return false; v.abort.abort(); return true }
export const actionIsRunning = (rowId: string): boolean => inflight.has(rowId)

const safeEq = (a: string, b: string): boolean => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y) }

export async function executeApproved(ctx: AdminContext, who: Approver, previewId: string, approvalId: string, token: string, extra: { secret?: string; idempotencyKey?: string } = {}): Promise<ExecuteOutcome> {
  const row = ctx.db.get<RawAction>(sql`SELECT * FROM admin_actions WHERE id = ${previewId}`)
  const appr = ctx.db.get<ApprovalRow>(sql`SELECT * FROM admin_approvals WHERE id = ${approvalId} AND preview_id = ${previewId}`)
  const def = row ? getAction(row.action_id) : undefined
  if (!row || !appr || !def || typeof token !== 'string') return { ok: false, code: 'invalid_approval', message: 'That approval does not exist' }
  if (!safeEq(sha(token), appr.token_hash) || appr.user_id !== who.userId) return { ok: false, code: 'invalid_approval', message: 'That approval is not valid for you' }
  // Retry after an ambiguous response, or a second request with the same approval: report what happened, never run again.
  if (row.approval_id === approvalId || appr.used_at) {
    const cur = getActionRow(ctx.db, previewId)!
    return { ok: true, started: false, replayed: true, row: cur }
  }
  if (!userIsActiveAdmin(ctx.db, who.userId)) return { ok: false, code: 'not_admin', message: 'Administrator access required' }
  if (appr.context_ref !== who.contextRef) return { ok: false, code: 'wrong_context', message: 'This approval was made from a different session' }
  const now = ctx.now()
  const reject = (reason: string, code: 'stale_approval' | 'approval_expired', msg: string): ExecuteOutcome => {
    const at = now.toISOString()
    ctx.db.run(sql`UPDATE admin_approvals SET invalidated_at = ${at}, invalidated_reason = ${reason} WHERE id = ${approvalId} AND used_at IS NULL`)
    if (code === 'stale_approval') ctx.db.run(sql`UPDATE admin_actions SET status = 'rejected', error_code = ${reason}, finished_at = ${at} WHERE id = ${previewId} AND status = 'previewed'`)
    return { ok: false, code, message: msg, row: getActionRow(ctx.db, previewId)! }
  }
  if (appr.invalidated_at) return { ok: false, code: 'invalid_approval', message: 'That approval was withdrawn' }
  if (appr.expires_at < now.toISOString()) return reject('expired', 'approval_expired', 'The approval has expired; preview again')
  if (row.status !== 'previewed') return { ok: false, code: 'invalid_approval', message: 'That preview is no longer open', row: toRow(row) }
  if (appr.action_id !== row.action_id || appr.preview_hash !== row.preview_hash || appr.target_id !== row.target_id || appr.target_fingerprint !== row.target_fingerprint) return reject('binding_mismatch', 'stale_approval', 'The approval does not match this preview')
  if (def.needsSecret && !extra.secret) return { ok: false, code: 'secret_required', message: 'A passphrase is required' }
  if (def.needsSecret && extra.secret) { const bad = def.validateSecret?.(extra.secret); if (bad) return { ok: false, code: 'secret_invalid', message: safeText(bad, 200) } }

  // Time-of-check / time-of-use: recompute the preview from the LIVE target. Any change at all invalidates the approval.
  const target = jp<Record<string, unknown>>(row.target_json, {})
  const parsed = def.parseTarget(target)
  if (!parsed.ok) return reject('target_invalid', 'stale_approval', 'The target is no longer valid')
  const fresh = await def.preview(ctx, parsed.target)
  if ('refuse' in fresh) return reject(`refused:${fresh.refuse.code}`, 'stale_approval', 'The target can no longer be acted on')
  if (previewHashOf(def, parsed.targetId, parsed.target, fresh) !== row.preview_hash) return reject('target_changed', 'stale_approval', 'The target changed after you previewed it; preview again')

  const lock = def.lockGroup ?? def.id
  if (locks.has(lock)) return { ok: false, code: 'busy', message: 'A conflicting maintenance action is already running' }
  locks.add(lock)
  const at = now.toISOString()
  try {
    // Consume the approval and record the intent in ONE transaction, committed before anything is written to the Home.
    const claimed = ctx.db.transaction((tx) => {
      const t = tx as unknown as DrizzleDB
      const used = t.run(sql`UPDATE admin_approvals SET used_at = ${at} WHERE id = ${approvalId} AND used_at IS NULL AND invalidated_at IS NULL`)
      if (Number(used.changes) !== 1) return false
      const exec = t.run(sql`UPDATE admin_actions SET status = 'executing', approval_id = ${approvalId}, idempotency_key = ${extra.idempotencyKey ?? null}, intent_at = ${at}, started_at = ${at}, actor_user_id = ${who.userId} WHERE id = ${previewId} AND status = 'previewed'`)
      if (Number(exec.changes) !== 1) throw new Error('claim_failed')
      return true
    })
    if (!claimed) { locks.delete(lock); return { ok: true, started: false, replayed: true, row: getActionRow(ctx.db, previewId)! } }
  } catch {
    locks.delete(lock)
    return { ok: true, started: false, replayed: true, row: getActionRow(ctx.db, previewId)! }
  }
  const abort = new AbortController()
  const done = (async () => { await finish(ctx, def, previewId, parsed.target, { signal: abort.signal, secret: extra.secret, approved: fresh, actorUserId: who.userId, actionRowId: previewId }) })()
    .catch(() => undefined).finally(() => { locks.delete(lock); inflight.delete(previewId) })
  inflight.set(previewId, { done, abort })
  return { ok: true, started: true, replayed: false, row: getActionRow(ctx.db, previewId)! }
}

async function finish(ctx: AdminContext, def: ActionDef<Record<string, unknown>>, rowId: string, target: Record<string, unknown>, h: RunHandle): Promise<void> {
  let outcome: Record<string, FactValue> = {}
  let threw: 'not_applied' | 'unknown' | null = null
  let errorCode: string | null = null
  try { outcome = await def.run(ctx, target, h) } catch (e) {
    if (e instanceof NotApplied) { threw = 'not_applied'; errorCode = e.code } else { threw = 'unknown'; errorCode = 'run_error' }
  }
  let status: ActionStatus
  let verification: Record<string, unknown> | null = null
  if (threw === 'not_applied') status = 'failed'
  else {
    try {
      const v = await def.verify(ctx, target, outcome)
      verification = v.detail
      // A run that threw but whose effect is verifiably in place is reported as such, with the note.
      status = v.ok ? 'succeeded' : 'uncertain'
      if (v.ok && threw === 'unknown') verification = { ...v.detail, note: 'the operation reported an error but its effect was verified' }
      if (!v.ok && threw === 'unknown') errorCode = errorCode ?? 'run_error'
      if (!v.ok && !threw) errorCode = 'verification_failed'
    } catch { status = 'uncertain'; errorCode = errorCode ?? 'verification_unavailable' }
  }
  ctx.db.run(sql`UPDATE admin_actions SET status = ${status}, finished_at = ${ctx.now().toISOString()}, outcome_json = ${boundJson(outcome, 4000)}, verification_json = ${verification ? boundJson(verification, 4000) : null}, error_code = ${errorCode} WHERE id = ${rowId}`)
}

export function cancelAction(ctx: AdminContext, rowId: string): 'cancelling' | 'not_running' | 'not_cancellable' {
  const row = getActionRow(ctx.db, rowId)
  if (!row || row.status !== 'executing' || !inflight.has(rowId)) return 'not_running'
  const def = getAction(row.actionId)
  if (!def?.cancel) return 'not_cancellable'
  def.cancel(ctx, row.target)
  inflight.get(rowId)!.abort.abort()
  return 'cancelling'
}

/** At startup: anything left `executing` was interrupted. It is NEVER re-run; it is resolved honestly or recorded as uncertain. */
export async function recoverInterrupted(ctx: AdminContext): Promise<{ recovered: number; uncertain: number }> {
  const rows = ctx.db.all<RawAction>(sql`SELECT * FROM admin_actions WHERE status = 'executing'`)
  let recovered = 0, uncertain = 0
  for (const r of rows) {
    if (inflight.has(r.id)) continue
    const def = getAction(r.action_id)
    let verdict: 'applied' | 'not_applied' | 'unknown' = 'unknown'
    try { if (def?.recover) verdict = await def.recover(ctx, jp(r.target_json, {}), r.id) } catch { verdict = 'unknown' }
    const status: ActionStatus = verdict === 'applied' ? 'succeeded' : verdict === 'not_applied' ? 'failed' : 'uncertain'
    ctx.db.run(sql`UPDATE admin_actions SET status = ${status}, finished_at = ${ctx.now().toISOString()}, error_code = 'interrupted', verification_json = ${boundJson({ recovered: true, verdict })} WHERE id = ${r.id} AND status = 'executing'`)
    if (status === 'uncertain') uncertain++; else recovered++
  }
  return { recovered, uncertain }
}

// ---- read-only actions: no approval, but still previewed, bounded and ledgered ------------------------------------

export async function runReadOnly(ctx: AdminContext, actor: { userId: string } | null, actionId: string, rawTarget: unknown, origin: 'manual' | 'schedule' = 'manual', scheduleId: string | null = null): Promise<{ ok: true; row: ActionRow } | { ok: false; code: string; message: string }> {
  const def = getAction(actionId)
  if (!def) return { ok: false, code: 'unknown_action', message: 'There is no such action' }
  if (def.class !== 'read_only') return { ok: false, code: 'needs_approval', message: 'This action needs a preview and an approval' }
  if (actor && !userIsActiveAdmin(ctx.db, actor.userId)) return { ok: false, code: 'not_admin', message: 'Administrator access required' }
  const t = def.parseTarget(rawTarget)
  if (!t.ok) return { ok: false, code: 'invalid_target', message: t.message }
  const lock = def.lockGroup ?? def.id
  if (locks.has(lock)) return { ok: false, code: 'busy', message: 'This check is already running' }
  const p = await def.preview(ctx, t.target)
  if ('refuse' in p) return { ok: false, code: 'refused', message: p.refuse.message }
  const id = randomUUID(), at = ctx.now().toISOString()
  ctx.db.run(sql`INSERT INTO admin_actions (id, action_id, class, status, origin, actor_user_id, schedule_id, target_id, target_json, target_fingerprint, preview_json, preview_hash, preview_expires_at, intent_at, started_at, created_at)
    VALUES (${id}, ${def.id}, 'read_only', 'executing', ${origin}, ${actor?.userId ?? null}, ${scheduleId}, ${t.targetId}, ${boundJson(t.target, 4000)}, ${p.fingerprint}, ${boundJson(p, 16_000)}, ${previewHashOf(def, t.targetId, t.target, p)}, ${at}, ${at}, ${at}, ${at})`)
  locks.add(lock)
  const abort = new AbortController()
  const done = finish(ctx, def, id, t.target, { signal: abort.signal, approved: p, actorUserId: actor?.userId ?? null, actionRowId: id }).catch(() => undefined).finally(() => { locks.delete(lock); inflight.delete(id) })
  inflight.set(id, { done, abort })
  return { ok: true, row: getActionRow(ctx.db, id)! }
}
