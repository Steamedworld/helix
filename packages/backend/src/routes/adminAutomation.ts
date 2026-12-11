import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { DrizzleDB } from '../db/client'
import { makeRequireAdmin } from '../middleware/auth'
import { ok, err } from '../lib/response'
import { makeContext } from '../services/admin/context'
import { disableSchedule, getSchedule, listSchedules, MAX_SCHEDULES, FAILURES_TO_SUSPEND } from '../services/admin/schedules'
import { getDigest, listDigests, markDigestRead, unreadDigests } from '../services/admin/digest'
import { vetoStatus } from '../services/intel/governorVeto'

/**
 * Maintenance automation API (web console only). Schedules are created, changed and removed through the ordinary
 * preview/approve/execute routes with the action `schedule.configure`; the only direct write here is DISABLING a schedule,
 * which is always safe. The weekly digest is read-only apart from marking it read. The governor route reports the optional
 * pressure guard's decisions in plain words.
 */
export async function adminAutomationRoutes(app: FastifyInstance, opts: { db: DrizzleDB; localNodeId: string; dataDir: string }) {
  const { db } = opts
  const requireAdmin = makeRequireAdmin(db)
  const ctx = () => makeContext(db, opts.dataDir, opts.localNodeId)

  app.get('/admin/schedules', { preHandler: requireAdmin }, async () => ok({
    schedules: listSchedules(db, new Date()), limits: { max: MAX_SCHEDULES, failuresBeforeSuspend: FAILURES_TO_SUSPEND },
    note: 'There are no schedules until you create one. A schedule never runs outside its window or while someone is playing or converting.',
  }))
  app.get<{ Params: { id: string } }>('/admin/schedules/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const s = getSchedule(db, req.params.id, new Date())
    if (!s) { reply.status(404); return err('Not found') }
    return ok({ schedule: s })
  })
  app.post<{ Params: { id: string } }>('/admin/schedules/:id/disable', { preHandler: requireAdmin }, async (req, reply) => {
    const r = disableSchedule(ctx(), { userId: (req as FastifyRequest).user!.id }, req.params.id)
    if (!r.ok) { reply.status(r.code === 'not_found' ? 404 : 403); return err(r.code === 'not_found' ? 'Not found' : 'Administrator access required') }
    return ok({ disabled: true, stoppedRuns: r.stoppedRuns })
  })

  app.get('/admin/digests', { preHandler: requireAdmin }, async () => ok({ digests: listDigests(db), unread: unreadDigests(db) }))
  app.get<{ Params: { id: string } }>('/admin/digests/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const d = getDigest(db, req.params.id)
    if (!d) { reply.status(404); return err('Not found') }
    return ok({ digest: d })
  })
  app.post<{ Params: { id: string } }>('/admin/digests/:id/read', { preHandler: requireAdmin }, async (req, reply) => {
    if (!getDigest(db, req.params.id)) { reply.status(404); return err('Not found') }
    markDigestRead(db, req.params.id, new Date())
    return ok({ read: true })
  })

  app.get('/admin/governor', { preHandler: requireAdmin }, async () => ok({ governor: vetoStatus(db) }))
}
