import { sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { ok, err } from '../lib/response'
import type { DrizzleDB } from '../db/client'
import { makeRequireAuth } from '../middleware/auth'
import { getViewableLibraryIds } from '../lib/permissions'
import { buildItemCards } from '../services/library/itemCards'
import { unifyIds } from '../services/library/unify'
import { updatePreferences } from '../services/viewer/preferences'
import { makeScope } from '../services/intel/scope'
import { getIntelRuntime } from '../services/intel/runtime'
import { culturalContext, visibleItemIds } from '../services/cultural/member'
import { publishedReasons, usesCultureInSuggestions } from '../services/cultural/experience'
import { curate, ensureProfile, getConsent, profileSummary, programme, resetProfile, CURATOR_PREF, type Pick } from '../services/intel/curator'

/**
 * Personal Curator, member-facing. Reads only the signed-in member's own signals, only inside their libraries, and only
 * uses viewing history after they opt in. Off entirely while Helix Intelligence is off.
 */
export async function curatorRoutes(app: FastifyInstance, opts: { db: DrizzleDB; localNodeId: string; baseUrl?: string | null; dataDir?: string }) {
  const { db, localNodeId } = opts
  const baseUrl = opts.baseUrl ?? null
  const requireAuth = makeRequireAuth(db)
  const gate = (reply: { status: (n: number) => unknown }) => { if (getIntelRuntime(db).settings.enabled) return false; reply.status(404); return true }

  /** Collapse copies held by several Homes so each title appears once. */
  const unify = <T extends { mediaItemId: string }>(rows: T[], viewable: string[] | null) => {
    const u = unifyIds(db, rows.map((r) => r.mediaItemId), localNodeId, viewable)
    const seen = new Set<string>()
    const out: T[] = []
    for (const r of rows) { const id = u.repOf.get(r.mediaItemId) ?? r.mediaItemId; if (seen.has(id)) continue; seen.add(id); out.push({ ...r, mediaItemId: id }) }
    return { rows: out, alsoOn: u.alsoOn }
  }

  app.get('/discover/curator', { preHandler: requireAuth }, async (req, reply) => {
    if (gate(reply)) return err('Personal Curator is not enabled')
    const user = req.user!
    const viewable = await getViewableLibraryIds(user, db)
    const r = await curate(db, makeScope(viewable), user.id)
    const picks = unify<Pick>(r.picks, viewable)
    const over = unify<Pick>(r.overlooked.filter((o) => !picks.rows.some((p) => p.mediaItemId === o.mediaItemId)), viewable)
    const cards = await buildItemCards(db, [...picks.rows, ...over.rows].map((p) => p.mediaItemId), user.id, baseUrl, localNodeId, new Map([...picks.alsoOn, ...over.alsoOn]))
    // Wave XI-E: published context as extra, labelled reasons on picks already made (never a re-ranking). Absent while the
    // Cultural Bridge is off or withheld, or when the member turned it off; the response is then exactly the Wave IX one.
    const cctx = opts.dataDir ? culturalContext({ db, dataDir: opts.dataDir, now: () => new Date() }) : null
    if (cctx && usesCultureInSuggestions(db, user.id)) {
      const seen = new Set<string>()
      if (r.consent) {
        const done = db.all<{ id: string }>(sql`SELECT media_item_id AS id FROM watch_states WHERE user_id = ${user.id} AND completed = 1`).map((x) => x.id)
        const vis = visibleItemIds(db, done.filter((i) => cctx.itemWork.has(i)), viewable)
        for (const i of vis) seen.add(cctx.itemWork.get(i)!)
      }
      const pr = publishedReasons(cctx, [...picks.rows, ...over.rows].map((p) => p.mediaItemId), seen)
      const tag = <T extends { mediaItemId: string }>(rows: T[]) => rows.map((p) => (pr.has(p.mediaItemId) ? { ...p, published: pr.get(p.mediaItemId) } : p))
      return ok({ consent: r.consent, basis: r.basis, notices: r.notices, picks: tag(picks.rows), overlooked: tag(over.rows), items: cards, publishedBy: { name: (cctx.attribution as { producerName: string }).producerName, asOf: cctx.asOf } })
    }
    return ok({ consent: r.consent, basis: r.basis, notices: r.notices, picks: picks.rows, overlooked: over.rows, items: cards })
  })

  app.put<{ Body: { enabled?: unknown } }>('/discover/curator/consent', { preHandler: requireAuth }, async (req, reply) => {
    if (gate(reply)) return err('Personal Curator is not enabled')
    if (typeof req.body?.enabled !== 'boolean') { reply.status(400); return err('enabled must be true or false') }
    await updatePreferences(db, req.user!.id, { [CURATOR_PREF]: req.body.enabled })
    if (!req.body.enabled) resetProfile(db, req.user!.id)
    return ok({ consent: req.body.enabled })
  })

  // The member's own profile, as weights. Never titles or viewing dates.
  app.get('/discover/curator/profile', { preHandler: requireAuth }, async (req, reply) => {
    if (gate(reply)) return err('Personal Curator is not enabled')
    const user = req.user!
    if (!(await getConsent(db, user.id))) return ok({ consent: false, profile: null })
    const built = await ensureProfile(db, makeScope(await getViewableLibraryIds(user, db)), user.id)
    return ok({ consent: true, profile: built && built.profile.seedCount > 0 ? profileSummary(db, built.profile) : null })
  })

  // Reset: forget what was learned. Consent is unchanged; with consent the profile is rebuilt from current history on next use.
  app.delete('/discover/curator/profile', { preHandler: requireAuth }, async (req, reply) => {
    if (gate(reply)) return err('Personal Curator is not enabled')
    resetProfile(db, req.user!.id)
    return ok({ reset: true })
  })

  app.post<{ Body: { themeId?: unknown; minutes?: unknown; count?: unknown } }>('/discover/curator/programme', { preHandler: requireAuth }, async (req, reply) => {
    if (gate(reply)) return err('Personal Curator is not enabled')
    const b = req.body ?? {}
    if ((b.themeId !== undefined && typeof b.themeId !== 'string') || (b.minutes !== undefined && typeof b.minutes !== 'number') || (b.count !== undefined && typeof b.count !== 'number')) { reply.status(400); return err('Invalid programme request') }
    const user = req.user!
    const viewable = await getViewableLibraryIds(user, db)
    const p = await programme(db, makeScope(viewable), user.id, { themeId: b.themeId as string | undefined, minutes: b.minutes as number | undefined, count: b.count as number | undefined })
    if (!p) { reply.status(400); return err('Unknown theme') }
    const cards = await buildItemCards(db, p.items.map((i) => i.mediaItemId), user.id, baseUrl, localNodeId)
    return ok({ ...p, items: p.items, cards })
  })
}
