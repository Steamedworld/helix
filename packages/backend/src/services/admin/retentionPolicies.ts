import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import type { AdminSettings } from './types'

const DAY = 86_400_000

type RetentionSettings = AdminSettings['retention']
export interface RetentionCounters { findingsDeleted: number; actionsDeleted: number; samplesRolledUp: number; samplesDeleted: number; trendsDeleted: number; jobRunsDeleted: number; digestsDeleted: number }

/**
 * A retention policy governs one class of administration data. Each class has its own period and its own protection
 * rule: what must never be removed, whatever its age. Every `admin_*` table is named by exactly one policy, or is listed
 * in RETENTION_EXEMPT with the reason (configuration, or removed together with its parent row).
 */
export interface RetentionPolicy {
  id: string
  title: string
  dataClass: string
  tables: string[]
  /** The period in days, or null when the data is kept until an administrator removes it. */
  days(r: RetentionSettings): number | null
  /** What is never removed, whatever its age. */
  protects: string
  apply(tx: DrizzleDB, now: Date, days: number, out: RetentionCounters): void
}

const cut = (now: Date, days: number) => new Date(now.getTime() - days * DAY).toISOString()

export const RETENTION_POLICIES: readonly RetentionPolicy[] = [
  {
    id: 'admin.findings', title: 'Resolved findings', dataClass: 'admin.findings', tables: ['admin_findings'],
    days: (r) => r.resolvedFindingsDays,
    protects: 'open, acknowledged and snoozed findings are kept until resolved',
    apply(tx, now, days, out) {
      out.findingsDeleted = Number(tx.run(sql`DELETE FROM admin_findings WHERE status = 'resolved' AND resolved_at IS NOT NULL AND resolved_at < ${cut(now, days)}`).changes)
    },
  },
  {
    id: 'admin.actions', title: 'Administrative action ledger', dataClass: 'admin.actions', tables: ['admin_actions'],
    days: (r) => r.actionLedgerDays,
    protects: 'previewed, executing and uncertain actions are kept: evidence for an unresolved or incomplete operation is never removed',
    apply(tx, now, days, out) {
      out.actionsDeleted = Number(tx.run(sql`DELETE FROM admin_actions WHERE created_at < ${cut(now, days)} AND status IN ('succeeded', 'failed', 'expired', 'rejected', 'cancelled')`).changes)
    },
  },
  {
    id: 'admin.samples', title: 'Diagnostic samples and job runs', dataClass: 'admin.samples', tables: ['admin_samples', 'admin_job_runs'],
    days: (r) => r.diagnosticSamplesDays,
    protects: 'samples roll up into daily trends before they are removed; today is never rolled up',
    apply(tx, now, days, out) {
      const today = now.toISOString().slice(0, 10)
      const cutSamples = cut(now, days)
      const rows = tx.all<{ metric: string; day: string; mn: number; mx: number; av: number; n: number }>(sql`
        SELECT metric, substr(at, 1, 10) AS day, min(value) AS mn, max(value) AS mx, avg(value) AS av, count(*) AS n
        FROM admin_samples WHERE at < ${cutSamples} AND substr(at, 1, 10) < ${today} GROUP BY metric, substr(at, 1, 10)`)
      for (const d of rows) {
        tx.run(sql`INSERT INTO admin_trends (metric, day, min, max, avg, n) VALUES (${d.metric}, ${d.day}, ${d.mn}, ${d.mx}, ${d.av}, ${d.n})
          ON CONFLICT(metric, day) DO UPDATE SET min = excluded.min, max = excluded.max, avg = excluded.avg, n = excluded.n`)
      }
      out.samplesRolledUp = rows.length
      out.samplesDeleted = Number(tx.run(sql`DELETE FROM admin_samples WHERE at < ${cutSamples}`).changes)
      out.jobRunsDeleted = Number(tx.run(sql`DELETE FROM admin_job_runs WHERE started_at < ${cutSamples}`).changes)
    },
  },
  {
    id: 'admin.trends', title: 'Aggregated trends and weekly digests', dataClass: 'admin.trends', tables: ['admin_trends', 'admin_digests'],
    days: (r) => r.trendDays,
    protects: 'nothing beyond age: trends are summaries of data already rolled up',
    apply(tx, now, days, out) {
      out.trendsDeleted = Number(tx.run(sql`DELETE FROM admin_trends WHERE day < ${cut(now, days).slice(0, 10)}`).changes)
      out.digestsDeleted = Number(tx.run(sql`DELETE FROM admin_digests WHERE created_at < ${cut(now, days)}`).changes)
    },
  },
  {
    id: 'admin.backup_records', title: 'Backup records', dataClass: 'admin.backup_records', tables: ['admin_backups'],
    days: () => null,
    protects: 'backup records are kept until an administrator removes them; Helix never prunes backups or their records',
    apply() { /* kept */ },
  },
]

/** Tables that no age-based policy applies to, with the reason. */
export const RETENTION_EXEMPT: Readonly<Record<string, string>> = {
  admin_finding_events: 'removed with its finding (cascade)',
  admin_approvals: 'removed with its action (cascade)',
  admin_rule_state: 'rule bookkeeping, one row per rule',
  admin_state: 'probe cursors and remembered observations, one row per key',
  admin_settings: 'configuration',
  admin_schedules: 'configuration: removed only by the owner',
  admin_backup_destinations: 'configuration: removed only by the owner',
}

export const retentionPolicyIds = (): Set<string> => new Set(RETENTION_POLICIES.map((p) => p.id))
