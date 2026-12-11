import type { DrizzleDB } from '../../db/client'
import { readAdminSettings } from './settings'
import { RETENTION_POLICIES, type RetentionCounters } from './retentionPolicies'

export type RetentionResult = RetentionCounters

/**
 * Applies every class-specific retention policy in one transaction. Open, acknowledged and snoozed findings are kept
 * until resolved. Evidence for an unresolved or incomplete operation (previewed, executing, uncertain) is never removed,
 * whatever its age. Detailed samples roll up into daily trends before they are deleted. Existing Wave VI retention jobs
 * are not touched here.
 */
export function applyRetention(db: DrizzleDB, now: Date, over: Partial<ReturnType<typeof readAdminSettings>['retention']> = {}): RetentionResult {
  const r = { ...readAdminSettings(db).retention, ...over }
  const out: RetentionResult = { findingsDeleted: 0, actionsDeleted: 0, samplesRolledUp: 0, samplesDeleted: 0, trendsDeleted: 0, jobRunsDeleted: 0, digestsDeleted: 0 }
  db.transaction((tx) => {
    const t = tx as unknown as DrizzleDB
    for (const p of RETENTION_POLICIES) {
      const days = p.days(r)
      if (days !== null) p.apply(t, now, days, out)
    }
  })
  return out
}
