import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { readAdminSettings } from './settings'

const DAY = 86_400_000
export interface RetentionResult { findingsDeleted: number; actionsDeleted: number; samplesRolledUp: number; samplesDeleted: number; trendsDeleted: number; jobRunsDeleted: number; digestsDeleted: number }

/**
 * Retention. Open, acknowledged and snoozed findings are kept until resolved. Evidence for an unresolved or incomplete
 * operation (previewed, executing, uncertain) is never removed, whatever its age. Detailed samples roll up into daily
 * trends before they are deleted, so a long-term trend survives. Existing Wave VI retention jobs are not touched here.
 */
export function applyRetention(db: DrizzleDB, now: Date, over: Partial<ReturnType<typeof readAdminSettings>['retention']> = {}): RetentionResult {
  const r = { ...readAdminSettings(db).retention, ...over }
  const cut = (days: number) => new Date(now.getTime() - days * DAY).toISOString()
  const out: RetentionResult = { findingsDeleted: 0, actionsDeleted: 0, samplesRolledUp: 0, samplesDeleted: 0, trendsDeleted: 0, jobRunsDeleted: 0, digestsDeleted: 0 }
  db.transaction((tx) => {
    const t = tx as unknown as DrizzleDB
    out.findingsDeleted = Number(t.run(sql`DELETE FROM admin_findings WHERE status = 'resolved' AND resolved_at IS NOT NULL AND resolved_at < ${cut(r.resolvedFindingsDays)}`).changes)
    // Terminal action records only. A preview that never ran counts once it has expired; uncertain and executing never go.
    out.actionsDeleted = Number(t.run(sql`DELETE FROM admin_actions WHERE created_at < ${cut(r.actionLedgerDays)} AND status IN ('succeeded', 'failed', 'expired', 'rejected', 'cancelled')`).changes)
    // Daily aggregates first, then the detailed rows that fed them.
    const today = now.toISOString().slice(0, 10)
    const cutSamples = cut(r.diagnosticSamplesDays)
    const days = t.all<{ metric: string; day: string; mn: number; mx: number; av: number; n: number }>(sql`
      SELECT metric, substr(at, 1, 10) AS day, min(value) AS mn, max(value) AS mx, avg(value) AS av, count(*) AS n
      FROM admin_samples WHERE at < ${cutSamples} AND substr(at, 1, 10) < ${today} GROUP BY metric, substr(at, 1, 10)`)
    for (const d of days) {
      t.run(sql`INSERT INTO admin_trends (metric, day, min, max, avg, n) VALUES (${d.metric}, ${d.day}, ${d.mn}, ${d.mx}, ${d.av}, ${d.n})
        ON CONFLICT(metric, day) DO UPDATE SET min = excluded.min, max = excluded.max, avg = excluded.avg, n = excluded.n`)
    }
    out.samplesRolledUp = days.length
    out.samplesDeleted = Number(t.run(sql`DELETE FROM admin_samples WHERE at < ${cutSamples}`).changes)
    out.trendsDeleted = Number(t.run(sql`DELETE FROM admin_trends WHERE day < ${cut(r.trendDays).slice(0, 10)}`).changes)
    out.jobRunsDeleted = Number(t.run(sql`DELETE FROM admin_job_runs WHERE started_at < ${cut(r.diagnosticSamplesDays)}`).changes)
    out.digestsDeleted = Number(t.run(sql`DELETE FROM admin_digests WHERE created_at < ${cut(r.trendDays)}`).changes)
  })
  return out
}
