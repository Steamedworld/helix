import { randomUUID } from 'crypto'
import { sql } from 'drizzle-orm'
import type { AdminContext } from './types'
import { applyRetention, type RetentionResult } from './retention'
import { ensureWeeklyDigest } from './digest'
import { playbackActive } from './engine'
import { runDueSchedules, type TickDeps, type TickResult } from './schedules'
import { getState, setState } from './probeKit'

const RETENTION_EVERY_MS = 23 * 3_600_000

export interface HousekeepingResult { schedules: TickResult[]; digest: { created: boolean; reason?: string }; retention: { status: 'ran' | 'not_due' | 'deferred_busy' | 'failed'; counters?: RetentionResult } }

/**
 * What the background driver does after the read-only health cycle: start owner-configured schedules that are due, write
 * the weekly digest when a week has completed, and apply each data class's retention policy about once a day. Each part
 * stands alone: one failing never stops the others.
 */
export async function runHousekeeping(ctx: AdminContext, deps: TickDeps = {}): Promise<HousekeepingResult> {
  const out: HousekeepingResult = { schedules: [], digest: { created: false, reason: 'error' }, retention: { status: 'not_due' } }
  try { out.schedules = await runDueSchedules(ctx, deps) } catch { /* recorded by the next tick's reconcile */ }
  try { out.digest = ensureWeeklyDigest(ctx) } catch { out.digest = { created: false, reason: 'error' } }
  try {
    const now = ctx.now()
    const last = getState<{ at: string }>(ctx.db, 'retention_last')
    if (last && now.getTime() - Date.parse(last.at) < RETENTION_EVERY_MS) out.retention = { status: 'not_due' }
    else if (deps.busy ? deps.busy() : ctx.busy ? ctx.busy() : playbackActive(ctx)) out.retention = { status: 'deferred_busy' }
    else {
      const started = now.toISOString()
      const counters = applyRetention(ctx.db, now)
      const finished = ctx.now().toISOString()
      ctx.db.run(sql`INSERT INTO admin_job_runs (id, job, trigger, started_at, finished_at, outcome, detail_json) VALUES (${randomUUID()}, 'retention', 'schedule', ${started}, ${finished}, 'ok', ${JSON.stringify(counters)})`)
      setState(ctx.db, 'retention_last', { at: finished }, now)
      out.retention = { status: 'ran', counters }
    }
  } catch { out.retention = { status: 'failed' } }
  return out
}
