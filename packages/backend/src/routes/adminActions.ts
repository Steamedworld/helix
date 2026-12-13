import type { FastifyInstance, FastifyRequest } from 'fastify'
import { sealAdministration } from '../services/admin/registry'
import type { DrizzleDB } from '../db/client'
import { makeRequireAdmin } from '../middleware/auth'
import { ok, err } from '../lib/response'
import { makeContext } from '../services/admin/context'
import { approvePreview, cancelAction, createPreview, executeApproved, getActionRow, listActionRows, listActions, runReadOnly } from '../services/admin/actions'
import '../services/admin/registry'
import { adminAutomationRoutes } from './adminAutomation'
import { adminCulturalRoutes } from './adminCultural'

/**
 * Maintenance authorization API. Preview, approve and execute are three separate administrator calls; the server
 * enforces the binding between them (see services/admin/actions.ts). Execution is asynchronous: the response says the
 * action has STARTED, never that it succeeded. Poll `GET /admin/actions/:id` for the verified outcome.
 */
export async function adminActionRoutes(app: FastifyInstance, opts: { db: DrizzleDB; localNodeId: string; dataDir: string }) {
  // Probe, rule and action registration closes here, after every feature module has registered. An inconsistent registry stops start-up.
  sealAdministration()
  const { db } = opts
  await app.register(adminAutomationRoutes, { db, localNodeId: opts.localNodeId, dataDir: opts.dataDir })
  await app.register(adminCulturalRoutes, { db, dataDir: opts.dataDir })
  const requireAdmin = makeRequireAdmin(db)
  const ctx = () => makeContext(db, opts.dataDir, opts.localNodeId)
  const who = (req: FastifyRequest) => ({ userId: req.user!.id, contextRef: req.deviceSessionId ?? req.sessionId ?? 'none' })
  const status = (code: string): number => ({ unknown_action: 404, invalid_target: 400, refused: 409, too_many_previews: 429, not_admin: 403, not_found: 404, not_previewed: 409, expired: 410, confirmation_required: 400, different_administrator: 403, read_only: 400, invalid_approval: 403, approval_expired: 410, wrong_context: 403, stale_approval: 409, busy: 409, secret_required: 400, secret_invalid: 400, needs_approval: 400 } as Record<string, number>)[code] ?? 400

  app.get('/admin/actions/registry', { preHandler: requireAdmin }, async () => ok({ actions: listActions() }))

  app.get<{ Querystring: { status?: string; action?: string; limit?: string } }>('/admin/actions', { preHandler: requireAdmin }, async (req) =>
    ok({ actions: listActionRows(db, { status: req.query.status, actionId: req.query.action, limit: Number(req.query.limit) || undefined }) }))

  app.get<{ Params: { id: string } }>('/admin/actions/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const row = getActionRow(db, req.params.id)
    if (!row) { reply.status(404); return err('Not found') }
    return ok({ action: row })
  })

  app.post<{ Params: { id: string }; Body: { target?: unknown; findingId?: string } }>('/admin/actions/:id/preview', { preHandler: requireAdmin }, async (req, reply) => {
    const r = await createPreview(ctx(), { userId: req.user!.id }, req.params.id, req.body?.target ?? {}, { findingId: typeof req.body?.findingId === 'string' ? req.body.findingId : null })
    if (!r.ok) { reply.status(status(r.code)); return err(r.message, r.reason ? { reason: r.reason } : undefined) }
    return ok(r)
  })

  app.post<{ Params: { previewId: string }; Body: { confirm?: string } }>('/admin/actions/previews/:previewId/approve', { preHandler: requireAdmin }, async (req, reply) => {
    const r = approvePreview(ctx(), who(req), req.params.previewId, typeof req.body?.confirm === 'string' ? req.body.confirm : undefined)
    if (!r.ok) { reply.status(status(r.code)); return err(r.code === 'confirmation_required' ? 'Type the confirmation phrase exactly to approve this action' : 'This preview cannot be approved') }
    return ok(r)
  })

  app.post<{ Params: { previewId: string }; Body: { approvalId?: string; token?: string; secret?: string; idempotencyKey?: string } }>('/admin/actions/previews/:previewId/execute', { preHandler: requireAdmin }, async (req, reply) => {
    const b = req.body ?? {}
    if (typeof b.approvalId !== 'string' || typeof b.token !== 'string') { reply.status(400); return err('approvalId and token are required') }
    const r = await executeApproved(ctx(), who(req), req.params.previewId, b.approvalId, b.token, { secret: typeof b.secret === 'string' ? b.secret : undefined, idempotencyKey: typeof b.idempotencyKey === 'string' ? b.idempotencyKey.slice(0, 80) : undefined })
    if (!r.ok) { reply.status(status(r.code)); return { ...err(r.message), code: r.code } }
    reply.status(r.started ? 202 : 200)
    return ok({ started: r.started, replayed: r.replayed, action: r.row })
  })

  app.post<{ Params: { id: string }; Body: { target?: unknown } }>('/admin/actions/:id/run', { preHandler: requireAdmin }, async (req, reply) => {
    const r = await runReadOnly(ctx(), { userId: req.user!.id }, req.params.id, req.body?.target ?? {})
    if (!r.ok) { reply.status(status(r.code)); return err(r.message) }
    reply.status(202)
    return ok({ action: r.row })
  })

  app.post<{ Params: { id: string } }>('/admin/actions/:id/cancel', { preHandler: requireAdmin }, async (req, reply) => {
    const r = cancelAction(ctx(), req.params.id)
    if (r !== 'cancelling') { reply.status(409); return err(r === 'not_running' ? 'That action is not running' : 'That action cannot be cancelled') }
    return ok({ cancelling: true })
  })
}
