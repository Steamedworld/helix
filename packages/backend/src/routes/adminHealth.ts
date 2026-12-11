import type { FastifyInstance, FastifyRequest } from 'fastify'
import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../db/client'
import { makeRequireAdmin } from '../middleware/auth'
import { ok, err } from '../lib/response'
import { makeContext } from '../services/admin/context'
import { runHealthCycle } from '../services/admin/engine'
import { acknowledgeFinding, findingEvents, getFinding, listFindings, resolveFinding, ruleStates, snoozeFinding, summarize, unacknowledgeFinding, type FindingQuery } from '../services/admin/ledger'
import { RULES } from '../services/admin/registry'
import { AdminSettingsError, readAdminSettings, writeAdminSettings } from '../services/admin/settings'
import type { FindingStatus, Severity } from '../services/admin/types'

const STATUSES = new Set(['open', 'acknowledged', 'snoozed', 'resolved', 'unresolved'])
const SEVERITIES = new Set(['info', 'attention', 'action'])
const LIFECYCLE_ERR: Record<string, [number, string]> = {
  not_found: [404, 'Finding not found'], already_resolved: [409, 'That finding is already resolved'], invalid_state: [409, 'That is not possible in the finding\'s current state'], invalid_until: [400, 'Choose a time between one minute and 90 days from now'],
}

/**
 * Wave IX administration read/write API. Every route is administrator-only (the auth class is also enforced by the
 * route inventory test). Reads come from the ledger: nothing here scans a library or walks a disk on the request path —
 * `POST /admin/health/probes/run` only starts the bounded background cycle and returns at once.
 */
export async function adminHealthRoutes(app: FastifyInstance, opts: { db: DrizzleDB; localNodeId: string; dataDir: string }) {
  const { db } = opts
  const requireAdmin = makeRequireAdmin(db)
  const ctx = () => makeContext(db, opts.dataDir, opts.localNodeId)
  const actor = (req: FastifyRequest) => req.user!.id

  app.get('/admin/health/summary', { preHandler: requireAdmin }, async () => {
    const summary = summarize(db)
    const attention = listFindings(db, { status: 'unresolved', limit: 25 }).findings
    const last = db.get<{ started_at: string; finished_at: string | null; outcome: string; trigger: string; detail_json: string }>(sql`SELECT * FROM admin_job_runs WHERE job = 'probes' ORDER BY started_at DESC LIMIT 1`)
    let probes: Record<string, { status: string; errorCode?: string }> = {}
    try { probes = last ? (JSON.parse(last.detail_json) as { probes: typeof probes }).probes : {} } catch { /* keep empty */ }
    return ok({
      generatedAt: new Date().toISOString(), summary, attention,
      lastCheck: last ? { startedAt: last.started_at, finishedAt: last.finished_at, outcome: last.outcome, trigger: last.trigger, probes } : null,
      // Nothing has been checked yet is unknown, not healthy.
      status: !last ? 'unknown' : summary.bySeverity.action > 0 ? 'action' : summary.bySeverity.attention > 0 ? 'attention' : summary.unverified > 0 ? 'unverified' : 'ok',
    })
  })

  app.get<{ Querystring: { status?: string; severity?: string; area?: string; rule?: string; limit?: string; offset?: string } }>('/admin/health/findings', { preHandler: requireAdmin }, async (req, reply) => {
    const q = req.query
    if (q.status && !STATUSES.has(q.status)) { reply.status(400); return err('Unknown status') }
    if (q.severity && !SEVERITIES.has(q.severity)) { reply.status(400); return err('Unknown severity') }
    const query: FindingQuery = { status: q.status as FindingStatus | 'unresolved' | undefined, severity: q.severity as Severity | undefined, area: q.area, ruleId: q.rule, limit: Number(q.limit) || undefined, offset: Number(q.offset) || undefined }
    return ok(listFindings(db, query))
  })

  app.get<{ Params: { id: string } }>('/admin/health/findings/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const finding = getFinding(db, req.params.id)
    if (!finding) { reply.status(404); return err('Finding not found') }
    return ok({ finding, events: findingEvents(db, finding.id) })
  })

  const lifecycleRoute = (name: 'acknowledge' | 'unacknowledge' | 'snooze' | 'resolve') =>
    app.post<{ Params: { id: string }; Body: { note?: unknown; until?: unknown } }>(`/admin/health/findings/:id/${name}`, { preHandler: requireAdmin }, async (req, reply) => {
      const body = (req.body ?? {}) as { note?: unknown; until?: unknown }
      const note = typeof body.note === 'string' ? body.note : undefined
      const now = new Date()
      const r = name === 'acknowledge' ? acknowledgeFinding(db, req.params.id, actor(req), now, note)
        : name === 'unacknowledge' ? unacknowledgeFinding(db, req.params.id, actor(req), now)
        : name === 'resolve' ? resolveFinding(db, req.params.id, actor(req), now, note)
        : snoozeFinding(db, req.params.id, actor(req), now, typeof body.until === 'string' ? body.until : '', note)
      if (!r.ok) { const [code, msg] = LIFECYCLE_ERR[r.code]; reply.status(code); return err(msg) }
      return ok({ finding: r.finding })
    })
  for (const n of ['acknowledge', 'unacknowledge', 'snooze', 'resolve'] as const) lifecycleRoute(n)

  // Starts the bounded background cycle and returns immediately. It never runs on the request path.
  app.post('/admin/health/probes/run', { preHandler: requireAdmin }, async (_req, reply) => {
    void runHealthCycle(ctx(), { trigger: 'manual' }).catch(() => undefined)
    reply.status(202)
    return ok({ started: true })
  })

  app.get('/admin/health/rules', { preHandler: requireAdmin }, async () => {
    const states = new Map(ruleStates(db).map((s) => [s.ruleId, s]))
    return ok({ rules: RULES.map((r) => ({ id: r.id, version: r.version, title: r.title, area: r.area, probes: r.probes, state: states.get(r.id) ?? null })) })
  })

  app.get<{ Querystring: { limit?: string } }>('/admin/health/jobs', { preHandler: requireAdmin }, async (req) => {
    const limit = Math.max(1, Math.min(Number(req.query.limit) || 30, 100))
    const runs = db.all<{ id: string; job: string; trigger: string; started_at: string; finished_at: string | null; outcome: string; detail_json: string }>(sql`SELECT * FROM admin_job_runs ORDER BY started_at DESC LIMIT ${limit}`)
    return ok({ runs: runs.map((r) => ({ id: r.id, job: r.job, trigger: r.trigger, startedAt: r.started_at, finishedAt: r.finished_at, outcome: r.outcome, detail: (() => { try { return JSON.parse(r.detail_json) } catch { return {} } })() })) })
  })

  app.get('/admin/health/settings', { preHandler: requireAdmin }, async () => ok(readAdminSettings(db)))
  app.put<{ Body: unknown }>('/admin/health/settings', { preHandler: requireAdmin }, async (req, reply) => {
    try { return ok(writeAdminSettings(db, req.body)) } catch (e) {
      if (e instanceof AdminSettingsError) { reply.status(400); return err(e.message) }
      throw e
    }
  })
}
