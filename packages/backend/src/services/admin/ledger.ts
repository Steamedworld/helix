import { randomUUID } from 'crypto'
import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { boundJson, safeText } from './text'
import { SEVERITY_RANK, type Facts, type FindingDraft, type FindingStatus, type Remedy, type Rule, type Severity } from './types'

/**
 * The findings ledger. One row per (rule, subject): repeated observations update that row instead of adding duplicates,
 * and a problem that comes back after being resolved REOPENS its row (occurrence + 1, a `reopened` event), so the history
 * stays attached. Every lifecycle change is an event. Unavailable information is unknown, never healthy: a rule whose
 * probes did not all answer completely can add and update findings but can never resolve one.
 */
export interface FindingRow {
  id: string; ruleId: string; ruleVersion: number; subjectKind: string; subjectId: string; subjectLabel: string
  severity: Severity; status: FindingStatus; title: string; explanation: string
  facts: Facts; remedies: Remedy[]; uncertainty: string[]
  observedAt: string; firstSeenAt: string; lastSeenAt: string; observationCount: number; occurrence: number
  /** `current`: the latest complete check still sees it. `unverified`: the last check could not be completed, so this is the last known state. */
  verification: 'current' | 'unverified'
  snoozedUntil: string | null; acknowledgedAt: string | null; acknowledgedBy: string | null
  resolvedAt: string | null; resolvedBy: string | null; resolution: 'auto' | 'manual' | null
}
export interface FindingEvent { id: string; findingId: string; at: string; kind: string; actorUserId: string | null; detail: Record<string, unknown> }

interface RawRow {
  id: string; rule_id: string; rule_version: number; subject_kind: string; subject_id: string; subject_label: string; severity: Severity; status: FindingStatus
  title: string; explanation: string; facts_json: string; remedies_json: string; uncertainty_json: string; observed_at: string; first_seen_at: string; last_seen_at: string
  observation_count: number; occurrence: number; verification: 'current' | 'unverified'; snoozed_until: string | null; acknowledged_at: string | null; acknowledged_by: string | null
  ack_severity: Severity | null; resolved_at: string | null; resolved_by: string | null; resolution: 'auto' | 'manual' | null
}

const parse = <T>(s: string, fallback: T): T => { try { return JSON.parse(s) as T } catch { return fallback } }

export function toFinding(r: RawRow): FindingRow {
  return {
    id: r.id, ruleId: r.rule_id, ruleVersion: r.rule_version, subjectKind: r.subject_kind, subjectId: r.subject_id, subjectLabel: r.subject_label,
    severity: r.severity, status: r.status, title: r.title, explanation: r.explanation,
    facts: parse(r.facts_json, {}), remedies: parse(r.remedies_json, []), uncertainty: parse(r.uncertainty_json, []),
    observedAt: r.observed_at, firstSeenAt: r.first_seen_at, lastSeenAt: r.last_seen_at, observationCount: r.observation_count, occurrence: r.occurrence,
    verification: r.verification, snoozedUntil: r.snoozed_until, acknowledgedAt: r.acknowledged_at, acknowledgedBy: r.acknowledged_by,
    resolvedAt: r.resolved_at, resolvedBy: r.resolved_by, resolution: r.resolution,
  }
}

function event(db: DrizzleDB, findingId: string, at: string, kind: string, actor: string | null, detail: Record<string, unknown> = {}) {
  db.run(sql`INSERT INTO admin_finding_events (id, finding_id, at, kind, actor_user_id, detail_json) VALUES (${randomUUID()}, ${findingId}, ${at}, ${kind}, ${actor}, ${boundJson(detail, 2000)})`)
}

/** Bound and sanitise a draft before it is stored. */
function sanitise(d: FindingDraft): FindingDraft {
  return {
    ...d,
    subjectLabel: safeText(d.subjectLabel, 160), title: safeText(d.title, 160), explanation: safeText(d.explanation, 900),
    remedies: d.remedies.slice(0, 6).map((r) => ({ ...r, label: safeText(r.label, 100), guidance: safeText(r.guidance, 400) })),
    uncertainty: d.uncertainty.slice(0, 5).map((u) => safeText(u, 300)),
  }
}

export interface RuleEvaluation { rule: Rule; complete: boolean; drafts: FindingDraft[]; detail?: Record<string, unknown>; unobserved?: Array<{ subjectKind: string; subjectId: string }> }

export interface ReconcileSummary { created: number; updated: number; reopened: number; resolved: number; escalated: number; unverified: number; unsnoozed: number }

export function reconcile(db: DrizzleDB, evaluations: RuleEvaluation[], now: Date): ReconcileSummary {
  const at = now.toISOString()
  const sum: ReconcileSummary = { created: 0, updated: 0, reopened: 0, resolved: 0, escalated: 0, unverified: 0, unsnoozed: 0 }
  db.transaction((tx) => {
    const t = tx as unknown as DrizzleDB
    // Snoozes that ran out are open again; they never silently turn into resolutions.
    for (const s of t.all<{ id: string }>(sql`SELECT id FROM admin_findings WHERE status = 'snoozed' AND snoozed_until IS NOT NULL AND snoozed_until <= ${at}`)) {
      t.run(sql`UPDATE admin_findings SET status = 'open', snoozed_until = NULL, updated_at = ${at} WHERE id = ${s.id}`)
      event(t, s.id, at, 'unsnoozed', null, { reason: 'snooze_expired' })
      sum.unsnoozed++
    }
    for (const ev of evaluations) {
      const seen = new Set<string>()
      // Subjects the rule could not look at this time: what it says about them is the last known state, not a current observation.
      const unobserved = new Set((ev.unobserved ?? []).map((u) => `${u.subjectKind}\u0000${u.subjectId}`))
      for (const raw of ev.drafts) {
        const d = sanitise(raw)
        const key = `${d.subjectKind}\u0000${d.subjectId}`
        seen.add(key)
        const ex = t.get<RawRow>(sql`SELECT * FROM admin_findings WHERE rule_id = ${d.ruleId} AND subject_kind = ${d.subjectKind} AND subject_id = ${d.subjectId}`)
        const facts = boundJson(d.facts), remedies = boundJson(d.remedies, 4000), unc = boundJson(d.uncertainty, 2000)
        if (!ex) {
          const id = randomUUID()
          t.run(sql`INSERT INTO admin_findings (id, rule_id, rule_version, subject_kind, subject_id, subject_label, severity, status, title, explanation, facts_json, remedies_json, uncertainty_json,
            observed_at, first_seen_at, last_seen_at, observation_count, occurrence, verification, created_at, updated_at)
            VALUES (${id}, ${d.ruleId}, ${d.ruleVersion}, ${d.subjectKind}, ${d.subjectId}, ${d.subjectLabel}, ${d.severity}, 'open', ${d.title}, ${d.explanation}, ${facts}, ${remedies}, ${unc},
            ${d.observedAt}, ${at}, ${at}, 1, 1, ${unobserved.has(key) ? 'unverified' : 'current'}, ${at}, ${at})`)
          event(t, id, at, 'detected', null, { severity: d.severity, ruleVersion: d.ruleVersion })
          sum.created++
          continue
        }
        let status = ex.status
        let occurrence = ex.occurrence
        let snoozedUntil = ex.snoozed_until, ackAt = ex.acknowledged_at, ackBy = ex.acknowledged_by, ackSev = ex.ack_severity
        let resolvedAt = ex.resolved_at, resolvedBy = ex.resolved_by, resolution = ex.resolution
        if (ex.status === 'resolved') {
          status = 'open'; occurrence = ex.occurrence + 1
          event(t, ex.id, at, 'reopened', null, { occurrence, previousResolvedAt: ex.resolved_at, previousResolution: ex.resolution, severity: d.severity })
          snoozedUntil = null; ackAt = null; ackBy = null; ackSev = null; resolvedAt = null; resolvedBy = null; resolution = null
          sum.reopened++
        } else {
          if (ex.severity !== d.severity) {
            event(t, ex.id, at, 'severity_changed', null, { from: ex.severity, to: d.severity })
          }
          // A worse problem than the one that was acknowledged or snoozed is not hidden by that earlier decision.
          const baseline = ex.ack_severity ?? ex.severity
          if ((ex.status === 'acknowledged' || ex.status === 'snoozed') && SEVERITY_RANK[d.severity] > SEVERITY_RANK[baseline]) {
            status = 'open'; snoozedUntil = null; ackAt = null; ackBy = null; ackSev = null
            event(t, ex.id, at, 'escalated', null, { from: baseline, to: d.severity })
            sum.escalated++
          }
          sum.updated++
        }
        t.run(sql`UPDATE admin_findings SET rule_version = ${d.ruleVersion}, subject_label = ${d.subjectLabel}, severity = ${d.severity}, status = ${status}, title = ${d.title}, explanation = ${d.explanation},
          facts_json = ${facts}, remedies_json = ${remedies}, uncertainty_json = ${unc}, observed_at = ${d.observedAt}, last_seen_at = ${at}, observation_count = observation_count + 1,
          occurrence = ${occurrence}, verification = ${unobserved.has(key) ? 'unverified' : 'current'}, snoozed_until = ${snoozedUntil}, acknowledged_at = ${ackAt}, acknowledged_by = ${ackBy}, ack_severity = ${ackSev},
          resolved_at = ${resolvedAt}, resolved_by = ${resolvedBy}, resolution = ${resolution}, updated_at = ${at} WHERE id = ${ex.id}`)
      }
      const active = t.all<{ id: string; subject_kind: string; subject_id: string }>(sql`SELECT id, subject_kind, subject_id FROM admin_findings WHERE rule_id = ${ev.rule.id} AND status != 'resolved'`)
      for (const a of active) {
        if (seen.has(`${a.subject_kind}\u0000${a.subject_id}`)) continue
        if (ev.complete && !unobserved.has(`${a.subject_kind}\u0000${a.subject_id}`)) {
          t.run(sql`UPDATE admin_findings SET status = 'resolved', resolved_at = ${at}, resolved_by = NULL, resolution = 'auto', snoozed_until = NULL, updated_at = ${at} WHERE id = ${a.id}`)
          event(t, a.id, at, 'resolved', null, { resolution: 'auto', reason: 'no_longer_observed_by_complete_check' })
          sum.resolved++
        } else {
          // The check could not be completed: not seeing the problem proves nothing. Keep it, and say it is unverified.
          t.run(sql`UPDATE admin_findings SET verification = 'unverified', updated_at = ${at} WHERE id = ${a.id}`)
          sum.unverified++
        }
      }
      t.run(sql`INSERT INTO admin_rule_state (rule_id, rule_version, last_evaluated_at, last_complete_at, last_status, detail_json)
        VALUES (${ev.rule.id}, ${ev.rule.version}, ${at}, ${ev.complete ? at : null}, ${ev.complete ? 'complete' : 'incomplete'}, ${boundJson(ev.detail ?? {}, 1000)})
        ON CONFLICT(rule_id) DO UPDATE SET rule_version = excluded.rule_version, last_evaluated_at = excluded.last_evaluated_at,
          last_complete_at = CASE WHEN excluded.last_complete_at IS NULL THEN admin_rule_state.last_complete_at ELSE excluded.last_complete_at END,
          last_status = excluded.last_status, detail_json = excluded.detail_json`)
    }
  })
  return sum
}

// ---- administrator lifecycle ------------------------------------------------------------------------------------

export type LifecycleResult = { ok: true; finding: FindingRow } | { ok: false; code: 'not_found' | 'already_resolved' | 'invalid_state' | 'invalid_until' }

export function getFinding(db: DrizzleDB, id: string): FindingRow | null {
  const r = db.get<RawRow>(sql`SELECT * FROM admin_findings WHERE id = ${id}`)
  return r ? toFinding(r) : null
}

/** Records a lifecycle decision in the administrative action ledger (class `record`: nothing is executed by it). */
export function recordLedger(db: DrizzleDB, actionId: string, actor: string | null, targetId: string, detail: Record<string, unknown>, now: Date, status: 'succeeded' | 'failed' = 'succeeded', origin: 'manual' | 'schedule' | 'system' = 'manual') {
  const at = now.toISOString()
  db.run(sql`INSERT INTO admin_actions (id, action_id, class, status, origin, actor_user_id, target_id, target_json, target_fingerprint, preview_json, preview_hash, preview_expires_at, intent_at, started_at, finished_at, outcome_json, created_at)
    VALUES (${randomUUID()}, ${actionId}, 'record', ${status}, ${origin}, ${actor}, ${targetId}, ${boundJson({ id: targetId })}, '', '{}', '', ${at}, ${at}, ${at}, ${at}, ${boundJson(detail, 2000)}, ${at})`)
}

function lifecycle(db: DrizzleDB, id: string, actor: string, now: Date, kind: 'acknowledge' | 'snooze' | 'unacknowledge' | 'resolve', opts: { until?: string; note?: string } = {}): LifecycleResult {
  const at = now.toISOString()
  return db.transaction((tx) => {
    const t = tx as unknown as DrizzleDB
    const f = getFinding(t, id)
    if (!f) return { ok: false, code: 'not_found' } as const
    if (f.status === 'resolved') return { ok: false, code: 'already_resolved' } as const
    const note = opts.note ? safeText(opts.note, 300) : undefined
    if (kind === 'acknowledge') {
      if (f.status === 'acknowledged') return { ok: false, code: 'invalid_state' } as const
      t.run(sql`UPDATE admin_findings SET status = 'acknowledged', acknowledged_at = ${at}, acknowledged_by = ${actor}, ack_severity = ${f.severity}, snoozed_until = NULL, updated_at = ${at} WHERE id = ${id}`)
    } else if (kind === 'unacknowledge') {
      if (f.status !== 'acknowledged' && f.status !== 'snoozed') return { ok: false, code: 'invalid_state' } as const
      t.run(sql`UPDATE admin_findings SET status = 'open', acknowledged_at = NULL, acknowledged_by = NULL, ack_severity = NULL, snoozed_until = NULL, updated_at = ${at} WHERE id = ${id}`)
    } else if (kind === 'snooze') {
      const until = opts.until ? new Date(opts.until) : null
      if (!until || Number.isNaN(until.getTime()) || until.getTime() < now.getTime() + 60_000 || until.getTime() > now.getTime() + 90 * 86_400_000) return { ok: false, code: 'invalid_until' } as const
      t.run(sql`UPDATE admin_findings SET status = 'snoozed', snoozed_until = ${until.toISOString()}, ack_severity = ${f.severity}, updated_at = ${at} WHERE id = ${id}`)
    } else {
      t.run(sql`UPDATE admin_findings SET status = 'resolved', resolved_at = ${at}, resolved_by = ${actor}, resolution = 'manual', snoozed_until = NULL, updated_at = ${at} WHERE id = ${id}`)
    }
    const evKind = kind === 'resolve' ? 'resolved' : kind === 'snooze' ? 'snoozed' : kind === 'acknowledge' ? 'acknowledged' : 'unacknowledged'
    event(t, id, at, evKind, actor, { ...(note ? { note } : {}), ...(kind === 'snooze' ? { until: opts.until } : {}), ...(kind === 'resolve' ? { resolution: 'manual' } : {}) })
    recordLedger(t, `finding.${kind}`, actor, id, { ruleId: f.ruleId, subjectId: f.subjectId, from: f.status, ...(note ? { note } : {}) }, now)
    return { ok: true, finding: getFinding(t, id)! } as const
  })
}

export const acknowledgeFinding = (db: DrizzleDB, id: string, actor: string, now: Date, note?: string) => lifecycle(db, id, actor, now, 'acknowledge', { note })
export const unacknowledgeFinding = (db: DrizzleDB, id: string, actor: string, now: Date) => lifecycle(db, id, actor, now, 'unacknowledge')
export const snoozeFinding = (db: DrizzleDB, id: string, actor: string, now: Date, until: string, note?: string) => lifecycle(db, id, actor, now, 'snooze', { until, note })
export const resolveFinding = (db: DrizzleDB, id: string, actor: string, now: Date, note?: string) => lifecycle(db, id, actor, now, 'resolve', { note })

// ---- reads -------------------------------------------------------------------------------------------------------

export interface FindingQuery { status?: FindingStatus | 'unresolved'; severity?: Severity; area?: string; ruleId?: string; limit?: number; offset?: number }

export function listFindings(db: DrizzleDB, q: FindingQuery = {}): { findings: FindingRow[]; total: number } {
  const limit = Math.max(1, Math.min(q.limit ?? 100, 200)), offset = Math.max(0, Math.min(q.offset ?? 0, 100_000))
  const where = [sql`1 = 1`]
  if (q.status === 'unresolved') where.push(sql`status != 'resolved'`)
  else if (q.status) where.push(sql`status = ${q.status}`)
  if (q.severity) where.push(sql`severity = ${q.severity}`)
  if (q.ruleId) where.push(sql`rule_id = ${q.ruleId}`)
  if (q.area) where.push(sql`rule_id LIKE ${`${q.area.replace(/[^a-z_]/g, '')}.%`}`)
  const w = sql.join(where, sql` AND `)
  const total = db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_findings WHERE ${w}`)?.n ?? 0
  const rows = db.all<RawRow>(sql`SELECT * FROM admin_findings WHERE ${w}
    ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'snoozed' THEN 2 WHEN 'acknowledged' THEN 1 ELSE 3 END,
             CASE severity WHEN 'action' THEN 0 WHEN 'attention' THEN 1 ELSE 2 END, last_seen_at DESC, rule_id, subject_id, id LIMIT ${limit} OFFSET ${offset}`)
  return { findings: rows.map(toFinding), total }
}

export function findingEvents(db: DrizzleDB, id: string, limit = 200): FindingEvent[] {
  return db.all<{ id: string; finding_id: string; at: string; kind: string; actor_user_id: string | null; detail_json: string }>(
    sql`SELECT * FROM admin_finding_events WHERE finding_id = ${id} ORDER BY at DESC, rowid DESC LIMIT ${Math.min(limit, 500)}`,
  ).map((e) => ({ id: e.id, findingId: e.finding_id, at: e.at, kind: e.kind, actorUserId: e.actor_user_id, detail: parse(e.detail_json, {}) }))
}

export interface FindingSummary {
  open: number; acknowledged: number; snoozed: number; resolved: number
  /** open + acknowledged + snoozed. Acknowledging or snoozing a finding NEVER lowers this: the problem is still there. */
  unresolved: number
  bySeverity: Record<Severity, number>
  unverified: number
}

export function summarize(db: DrizzleDB): FindingSummary {
  const s: FindingSummary = { open: 0, acknowledged: 0, snoozed: 0, resolved: 0, unresolved: 0, bySeverity: { info: 0, attention: 0, action: 0 }, unverified: 0 }
  for (const r of db.all<{ status: FindingStatus; severity: Severity; verification: string; n: number }>(sql`SELECT status, severity, verification, count(*) AS n FROM admin_findings GROUP BY status, severity, verification`)) {
    s[r.status] += r.n
    if (r.status !== 'resolved') { s.unresolved += r.n; s.bySeverity[r.severity] += r.n; if (r.verification === 'unverified') s.unverified += r.n }
  }
  return s
}

export function ruleStates(db: DrizzleDB): Array<{ ruleId: string; ruleVersion: number; lastEvaluatedAt: string; lastCompleteAt: string | null; lastStatus: string }> {
  return db.all<{ rule_id: string; rule_version: number; last_evaluated_at: string; last_complete_at: string | null; last_status: string }>(sql`SELECT * FROM admin_rule_state ORDER BY rule_id`)
    .map((r) => ({ ruleId: r.rule_id, ruleVersion: r.rule_version, lastEvaluatedAt: r.last_evaluated_at, lastCompleteAt: r.last_complete_at, lastStatus: r.last_status }))
}
