import type { FastifyInstance } from 'fastify'
import type { DrizzleDB } from '../db/client'
import { makeRequireAdmin } from '../middleware/auth'
import { ok } from '../lib/response'
import { sql } from 'drizzle-orm'
import { activeCulturalView, bridgeStatus, listInbox, reconcileAtStartup, type BridgeCtx } from '../services/cultural/bridge'
import { effectiveMappings, indexView, itemRef, listMappings, propose } from '../services/cultural/mapping'

/**
 * Wave XI-A Cultural Bridge visibility for Helix Control (administrator only, read-only). Changes go through the
 * maintenance actions `cultural.*` (preview → approve → execute). Member reads live in routes/cultural.ts (XI-B);
 * no endpoint that accepts an upload, and nothing here contacts Aravien or any other service.
 */
export async function adminCulturalRoutes(app: FastifyInstance, opts: { db: DrizzleDB; dataDir: string }) {
  const requireAdmin = makeRequireAdmin(opts.db)
  const c = (): BridgeCtx => ({ db: opts.db, dataDir: opts.dataDir, now: () => new Date() })
  // Completes an anchor advance interrupted by a crash. Never moves the anchor backwards; never throws into start-up.
  try { reconcileAtStartup(c()) } catch { /* the status endpoint reports what is wrong; ordinary Helix keeps working */ }
  app.get('/admin/cultural/status', { preHandler: requireAdmin }, async () => ok({ bridge: bridgeStatus(c()) }))
  app.get('/admin/cultural/inbox', { preHandler: requireAdmin }, async () => ok({ entries: listInbox(c()) }))

  // Wave XI-B: every identity decision with its effect under the current package (a revoked work's link is kept but inert).
  app.get('/admin/cultural/mappings', { preHandler: requireAdmin }, async () => {
    const a = activeCulturalView(c())
    const ix = a.view ? indexView(a.view) : null
    const confirmed = effectiveMappings(opts.db, ix).map((m) => ({ workId: m.workId, effectiveWorkId: m.effectiveWorkId, mediaItemId: m.mediaItemId, title: itemRef(opts.db, m.mediaItemId)?.title ?? null, workTitle: m.effectiveWorkId ? (ix?.works.get(m.effectiveWorkId)?.title ?? null) : null, state: m.state, decidedAt: m.decidedAt }))
    const rejected = listMappings(opts.db, { decision: 'rejected' }).map((m) => ({ workId: m.workId, mediaItemId: m.mediaItemId, title: itemRef(opts.db, m.mediaItemId)?.title ?? null, decidedAt: m.decidedAt }))
    return ok({ available: !!ix, confirmed, rejected })
  })
  // Proposals for films and shows that have no decision yet. Bounded; nothing here is ever confirmed automatically.
  app.get<{ Querystring: { limit?: string } }>('/admin/cultural/review', { preHandler: requireAdmin }, async (req) => {
    const a = activeCulturalView(c())
    if (!a.view) return ok({ available: false, proposals: [], scanned: 0 })
    const ix = indexView(a.view)
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200)
    const decided = new Set(listMappings(opts.db).map((m) => `${m.workId}|${m.mediaItemId}`))
    const linked = new Set(listMappings(opts.db, { decision: 'confirmed' }).map((m) => m.mediaItemId))
    const rows = opts.db.all<{ id: string }>(sql`SELECT id FROM media_items WHERE kind IN ('movie', 'show') ORDER BY sort_title, title, id LIMIT 5000`)
    const proposals = []
    for (const r of rows) {
      if (linked.has(r.id)) continue
      const item = itemRef(opts.db, r.id)!
      const p = propose(ix, item)
      p.candidates = p.candidates.filter((x) => !decided.has(`${x.workId}|${item.id}`))
      if (p.candidates.length === 0) continue
      proposals.push({ ...p, title: item.title, year: item.year, kind: item.kind })
      if (proposals.length >= limit) break
    }
    return ok({ available: true, proposals, scanned: rows.length })
  })
}
