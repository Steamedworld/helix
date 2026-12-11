import { sql } from 'drizzle-orm'
import { failed, result, type ProbeDef } from './probeKit'
import { listSchedules } from './schedules'
import { unreadDigests } from './digest'
import { vetoStatus } from '../intel/governorVeto'

/** Maintenance automation state: which schedules exist, what they last did, and whether the optional pressure guard is holding work. */
export const schedulesProbe: ProbeDef = {
  id: 'schedules', heavy: false,
  run(ctx) {
    try {
      const now = ctx.now()
      const s = listSchedules(ctx.db, now)
      const last = ctx.db.get<{ at: string | null }>(sql`SELECT max(finished_at) AS at FROM admin_job_runs WHERE job = 'retention'`)?.at ?? null
      const v = vetoStatus(ctx.db, 1)
      return result(ctx, 'schedules', 'ok', {
        schedules: s.map((x) => ({ id: x.id, action: x.actionId, title: x.actionTitle, state: x.state, enabled: x.enabled, outcome: x.lastOutcome, plain: x.plain, nextRunAt: x.nextRunAt, lastRunAt: x.lastRunAt, everyHours: x.intervalHours })),
        digestsUnread: unreadDigests(ctx.db), retentionLastRunAt: last,
        governor: { enabled: v.enabled, holding: v.holding, metrics: v.metrics },
      })
    } catch (e) { return failed(ctx, 'schedules', e) }
  },
}
