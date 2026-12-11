import { randomUUID } from 'crypto'
import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { activeConversionCount } from '../playback/transcodeSessions'
import { reconcile, type ReconcileSummary, type RuleEvaluation } from './ledger'
import { deferred, failed, type ProbeDef } from './probeKit'
import { PROBES, RULES } from './registry'
import { readAdminSettings } from './settings'
import type { AdminContext, AdminSettings, FindingDraft, ProbeResult, Rule } from './types'

/** True while someone is watching something: heavy probes then yield instead of competing with playback. */
export function playbackActive(ctx: AdminContext): boolean {
  if (activeConversionCount() > 0) return true
  try {
    const cutoff = new Date(ctx.now().getTime() - 2 * 60_000).toISOString()
    return (ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM playback_sessions WHERE state IN ('starting', 'playing') AND updated_at > ${cutoff}`)?.n ?? 0) > 0
  } catch { return false }
}

export async function runProbes(ctx: AdminContext, probes: ProbeDef[] = PROBES, only?: string[]): Promise<Record<string, ProbeResult>> {
  const out: Record<string, ProbeResult> = {}
  const busy = ctx.busy ? ctx.busy() : playbackActive(ctx)
  for (const p of probes) {
    if (only && !only.includes(p.id)) continue
    if (p.heavy && busy) { out[p.id] = deferred(ctx, p.id); continue }
    try { out[p.id] = await p.run(ctx) } catch (e) { out[p.id] = failed(ctx, p.id, e) }
    // Probes run one at a time and hand the event loop back between runs.
    await new Promise<void>((r) => setImmediate(r))
  }
  return out
}

/** Pure: probe facts + settings + time → drafts, per rule. Rules whose probes did not answer are skipped, and incomplete. */
export function evaluateRules(rules: Rule[], probes: Record<string, ProbeResult>, settings: AdminSettings, now: Date): RuleEvaluation[] {
  return rules.map((rule) => {
    const needed = rule.probes.map((id) => probes[id])
    const usable = needed.every((p) => p && (p.status === 'ok' || p.status === 'partial'))
    const complete = needed.every((p) => p && p.status === 'ok')
    if (!usable) return { rule, complete: false, drafts: [] as FindingDraft[], detail: { skipped: true } }
    try {
      const input = { probes, settings, now }
      return { rule, complete, drafts: rule.evaluate(input), detail: {}, unobserved: rule.unobserved?.(input) ?? [] }
    } catch {
      // A rule that throws proves nothing: no findings from it, and nothing it owns is resolved.
      return { rule, complete: false, drafts: [] as FindingDraft[], detail: { error: 'rule_error' } }
    }
  })
}

export interface CycleResult { runId: string; startedAt: string; finishedAt: string; probes: Record<string, { status: string; errorCode?: string; truncated?: boolean }>; reconcile: ReconcileSummary; skipped?: 'already_running' }

const inflight = new WeakMap<DrizzleDB, Promise<CycleResult>>()

/** One health cycle: probes (bounded, one at a time) → rules → ledger. At most one runs per Home at a time. */
export function runHealthCycle(ctx: AdminContext, opts: { trigger?: 'schedule' | 'manual' | 'startup'; only?: string[]; rules?: Rule[]; probes?: ProbeDef[] } = {}): Promise<CycleResult> {
  const existing = inflight.get(ctx.db)
  if (existing) return existing
  const p = (async (): Promise<CycleResult> => {
    const startedAt = ctx.now().toISOString()
    const runId = randomUUID()
    const settings = readAdminSettings(ctx.db)
    const rules = opts.rules ?? RULES
    let probeResults: Record<string, ProbeResult> = {}
    let summary: ReconcileSummary = { created: 0, updated: 0, reopened: 0, resolved: 0, escalated: 0, unverified: 0, unsnoozed: 0 }
    let outcome: 'ok' | 'failed' = 'ok'
    try {
      probeResults = await runProbes(ctx, opts.probes ?? PROBES, opts.only)
      // A partial run (`only`) can only speak for the rules whose probes it ran.
      const evals = evaluateRules(rules, probeResults, settings, ctx.now()).filter((e) => !opts.only || e.rule.probes.length === 0 || e.rule.probes.every((id) => opts.only!.includes(id)))
      summary = reconcile(ctx.db, evals, ctx.now())
    } catch { outcome = 'failed' }
    const finishedAt = ctx.now().toISOString()
    const brief = Object.fromEntries(Object.values(probeResults).map((r) => [r.probe, { status: r.status, ...(r.errorCode ? { errorCode: r.errorCode } : {}), ...(r.truncated ? { truncated: true } : {}) }]))
    ctx.db.run(sql`INSERT INTO admin_job_runs (id, job, trigger, started_at, finished_at, outcome, detail_json)
      VALUES (${runId}, 'probes', ${opts.trigger ?? 'manual'}, ${startedAt}, ${finishedAt}, ${outcome}, ${JSON.stringify({ probes: brief, reconcile: summary })})`)
    return { runId, startedAt, finishedAt, probes: brief, reconcile: summary }
  })().finally(() => { inflight.delete(ctx.db) })
  inflight.set(ctx.db, p)
  return p
}
