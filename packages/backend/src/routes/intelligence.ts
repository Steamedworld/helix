import type { FastifyInstance } from 'fastify'
import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../db/client'
import { ok, err } from '../lib/response'
import { makeRequireAdmin } from '../middleware/auth'
import { getIntelRuntime } from '../services/intel/runtime'
import { readSettings, validateSettings, writeSettings, SettingsError } from '../services/intel/settings'
import { reviewTheme, reviewEdge, reviewQueue, ReviewError } from '../services/intel/reviews'
import { HARDWARE_PROFILES } from '../services/intel/governor'
import { MODEL_PROFILES } from '../services/intel/providers/modelProfiles'

/**
 * Helix Control → Intelligence (administrators only). Diagnostics are aggregate counts and
 * provider health: never a query, a title, a member's history or a taste profile.
 * There is deliberately no endpoint that downloads or installs a model.
 */
export async function intelligenceRoutes(app: FastifyInstance, opts: { db: DrizzleDB }) {
  const { db } = opts
  const requireAdmin = makeRequireAdmin(db)

  app.get('/admin/intelligence/status', { preHandler: requireAdmin }, async () => {
    const rt = getIntelRuntime(db)
    const audit = db.get<{ n: number; bytes: number | null; last: string | null }>(sql`SELECT count(*) AS n, sum(bytes_sent) AS bytes, max(at) AS last FROM intel_disclosure_audit`)
    return ok({
      ...rt.status(),
      profiles: Object.values(MODEL_PROFILES).map((p) => ({ id: p.id, label: p.label, dims: p.dims, multilingual: p.multilingual, upstream: p.upstream, expectedLicense: p.expectedLicense })),
      // Aggregate only: how many members have a stored profile. Never whose, never what.
      curator: { profiles: db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_member_profiles`)?.n ?? 0 },
      lanDisclosure: { requests: audit?.n ?? 0, bytesSent: audit?.bytes ?? 0, lastAt: audit?.last ?? null },
    })
  })

  app.get('/admin/intelligence/settings', { preHandler: requireAdmin }, async () => ok(readSettings(db)))

  app.put<{ Body: unknown }>('/admin/intelligence/settings', { preHandler: requireAdmin }, async (req, reply) => {
    try {
      const s = validateSettings(req.body)
      writeSettings(db, s)
      getIntelRuntime(db).reconfigure()
      return ok(s)
    } catch (e) {
      if (e instanceof SettingsError) { reply.status(400); return err(e.message) }
      throw e
    }
  })

  app.get('/admin/intelligence/hardware-profiles', { preHandler: requireAdmin }, async () => ok({ profiles: Object.values(HARDWARE_PROFILES), recommended: 'low' }))

  // Dual-index model change: build a candidate beside the active model, activate only when complete, roll back if needed.
  // None of these download anything: the model must already be served by an endpoint the administrator approved.
  app.put<{ Body: { embedding?: unknown } }>('/admin/intelligence/candidate', { preHandler: requireAdmin }, async (req, reply) => {
    try {
      const cur = readSettings(db)
      const next = validateSettings({ ...cur, candidate: req.body?.embedding ?? null })
      writeSettings(db, next)
      getIntelRuntime(db).reconfigure()
      return ok({ candidate: next.candidate !== null })
    } catch (e) {
      if (e instanceof SettingsError) { reply.status(400); return err(e.message) }
      throw e
    }
  })
  app.post('/admin/intelligence/candidate/activate', { preHandler: requireAdmin }, async (_req, reply) => {
    const r = getIntelRuntime(db).activateCandidate()
    if (!r.ok) { reply.status(409); return err(r.reason === 'no_candidate' ? 'There is no candidate model' : 'The candidate index is not complete yet') }
    return ok({ activated: true })
  })
  app.post('/admin/intelligence/rollback', { preHandler: requireAdmin }, async (_req, reply) => {
    const r = getIntelRuntime(db).rollback()
    if (!r.ok) { reply.status(409); return err(r.reason === 'no_previous' ? 'There is no previous model' : 'The previous index is incomplete') }
    return ok({ rolledBack: true })
  })
  app.post('/admin/intelligence/models/prune', { preHandler: requireAdmin }, async () => ok({ removed: getIntelRuntime(db).pruneUnusedModels() }))

  // Re-check every document against the catalog and resume embedding. Idempotent.
  app.post('/admin/intelligence/reindex', { preHandler: requireAdmin }, async (_req, reply) => {
    const rt = getIntelRuntime(db)
    if (!rt.enabled) { reply.status(409); return err('Intelligence is not enabled or has no provider configured') }
    rt.reconfigure()
    return ok({ started: true })
  })

  // Provider health probe: embeds a fixed neutral phrase, so no catalog or member data is sent.
  app.post('/admin/intelligence/provider/test', { preHandler: requireAdmin }, async (_req, reply) => {
    const rt = getIntelRuntime(db)
    if (!rt.provider) { reply.status(409); return err('No provider configured') }
    const started = Date.now()
    try {
      const v = await rt.provider.embedQuery('health check')
      return ok({ ok: true, dims: v.length, latencyMs: Date.now() - started })
    } catch (e) {
      return ok({ ok: false, error: e instanceof Error ? e.message : 'failed', latencyMs: Date.now() - started })
    }
  })

  // Theme review: weakest inferred assertions first, with their evidence. Administrators only.
  app.get<{ Querystring: { theme?: string; limit?: string } }>('/admin/intelligence/themes/review', { preHandler: requireAdmin }, async (req, reply) => {
    try { return ok(await reviewQueue(db, typeof req.query.theme === 'string' ? req.query.theme : '', Number(req.query.limit) || 50)) }
    catch (e) { if (e instanceof ReviewError) { reply.status(400); return err(e.message) } throw e }
  })

  app.post<{ Body: { mediaItemId?: string; themeId?: string; decision?: string } }>('/admin/intelligence/themes/review', { preHandler: requireAdmin }, async (req, reply) => {
    const b = req.body ?? {}
    if (typeof b.mediaItemId !== 'string' || typeof b.themeId !== 'string' || typeof b.decision !== 'string') { reply.status(400); return err('mediaItemId, themeId and decision must be strings') }
    try { reviewTheme(db, req.user!.id, b.mediaItemId, b.themeId, b.decision as 'rejected'); return ok({ saved: true }) }
    catch (e) { if (e instanceof ReviewError) { reply.status(400); return err(e.message) } throw e }
  })

  app.post<{ Body: { a?: string; b?: string; relation?: string; decision?: string } }>('/admin/intelligence/relationships/review', { preHandler: requireAdmin }, async (req, reply) => {
    const b = req.body ?? {}
    if (typeof b.a !== 'string' || typeof b.b !== 'string' || typeof b.relation !== 'string' || typeof b.decision !== 'string') { reply.status(400); return err('a, b, relation and decision must be strings') }
    try { reviewEdge(db, req.user!.id, b.a, b.b, b.relation, b.decision as 'rejected'); return ok({ saved: true }) }
    catch (e) { if (e instanceof ReviewError) { reply.status(400); return err(e.message) } throw e }
  })
}
