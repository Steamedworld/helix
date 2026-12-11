import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { DrizzleDB } from '../db/client'
import { makeRequireAdmin } from '../middleware/auth'
import { ok, err } from '../lib/response'
import { makeContext } from '../services/admin/context'
import { disableSchedule, getSchedule, listSchedules, MAX_SCHEDULES, FAILURES_TO_SUSPEND } from '../services/admin/schedules'
import { getDigest, listDigests, markDigestRead, unreadDigests } from '../services/admin/digest'
import { vetoStatus } from '../services/intel/governorVeto'
import { checkDestination, listDestinations } from '../services/admin/backupDest'
import { listBackups } from '../services/admin/backupStore'
import { safeText } from '../services/admin/text'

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

  // Backup destinations (with a live identity check) and the backup records. Read-only; paths are shown to administrators only.
  app.get('/admin/backups', { preHandler: requireAdmin }, async () => {
    const c = ctx()
    const destinations = listDestinations(db).map((d) => { const chk = checkDestination(d, c); return { id: d.id, label: safeText(d.label, 60), kind: d.kind, path: d.path, state: chk.ok ? 'ok' : chk.state, reason: chk.ok ? 'This is the folder that was approved.' : chk.reason } })
    const backups = listBackups(db, undefined, 100).map((b) => ({ id: b.id, destinationId: b.destinationId, name: b.name, createdAt: b.createdAt, sizeBytes: b.sizeBytes, verifyStatus: b.verifyStatus, verifiedAt: b.verifiedAt, rehearsalStatus: b.rehearsalStatus, rehearsedAt: b.rehearsedAt }))
    return ok({ destinations, backups, note: 'Only a restore test proves a backup can be opened. Checking files proves it has not changed since it was written. Helix never deletes a backup.' })
  })

  app.get('/admin/governor', { preHandler: requireAdmin }, async () => ok({ governor: vetoStatus(db) }))
}
