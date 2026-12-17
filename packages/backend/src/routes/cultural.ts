import type { FastifyInstance } from 'fastify'
import { ok, err } from '../lib/response'
import type { DrizzleDB } from '../db/client'
import { makeRequireAuth } from '../middleware/auth'
import { getViewableLibraryIds } from '../lib/permissions'
import { buildItemCards } from '../services/library/itemCards'
import { availableCopies, culturalContext, publicWork, visibleItemIds } from '../services/cultural/member'
import { resolveWork } from '../services/cultural/mapping'
import { contextForItem, entityFor, listPathways, memberScope, outboundOf, pathwayFor, setUsesCultureInSuggestions, usesCultureInSuggestions } from '../services/cultural/experience'

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * Wave XI-B member read API, extended in XI-C..F with Pathways, Cultural Context, entities and the member's own setting. When the Cultural Bridge is off, or culture is withheld, every route
 * answers exactly like an unknown id. Public cultural knowledge and the member's own availability are separate objects;
 * availability is resolved in the member's current Scope and never reveals a copy, a count or a library they cannot see.
 * Linking a work to a title grants nothing: playback, viewing and downloads keep their existing checks.
 */
export async function culturalRoutes(app: FastifyInstance, opts: { db: DrizzleDB; dataDir: string; localNodeId: string; baseUrl?: string | null }) {
  const { db, dataDir, localNodeId } = opts
  const requireAuth = makeRequireAuth(db)
  const ctxOf = () => culturalContext({ db, dataDir, now: () => new Date() })
  const notFound = (reply: { status: (n: number) => unknown }) => { reply.status(404); return err('Not found') }

  app.get<{ Params: { workId: string } }>('/cultural/works/:workId', { preHandler: requireAuth }, async (req, reply) => {
    if (!ID.test(req.params.workId)) return notFound(reply)
    const ctx = ctxOf()
    if (!ctx) return notFound(reply)
    const r = resolveWork(ctx.ix, req.params.workId)
    const work = r ? publicWork(ctx, r.workId) : null
    if (!r || !work) return notFound(reply)
    const viewable = await getViewableLibraryIds(req.user!, db)
    const ids = availableCopies(db, ctx, r.workId, viewable)
    const items = await buildItemCards(db, ids, req.user!.id, opts.baseUrl ?? null, localNodeId)
    return ok({
      work: { ...work, ...(r.redirectedFrom ? { redirectedFrom: r.redirectedFrom } : {}) },
      attribution: ctx.attribution, source: { generation: ctx.generation, asOf: ctx.asOf, note: 'Revocations published after this package are not known to this Home until a newer package is imported.' },
      availability: { items },
    })
  })

  app.get<{ Params: { itemId: string } }>('/cultural/items/:itemId', { preHandler: requireAuth }, async (req, reply) => {
    const ctx = ctxOf()
    if (!ctx) return notFound(reply)
    const viewable = await getViewableLibraryIds(req.user!, db)
    if (!visibleItemIds(db, [req.params.itemId], viewable).has(req.params.itemId)) return notFound(reply)
    const workId = ctx.itemWork.get(req.params.itemId)
    const work = workId ? publicWork(ctx, workId) : null
    return ok({ work, attribution: work ? ctx.attribution : null, source: { generation: ctx.generation, asOf: ctx.asOf } })
  })
  const DAY = 86_400_000
  const sourceOf = (ctx: NonNullable<ReturnType<typeof ctxOf>>) => {
    const age = ctx.asOf ? Math.max(0, Math.floor((Date.now() - Date.parse(ctx.asOf)) / DAY)) : null
    return { generation: ctx.generation, asOf: ctx.asOf, ageDays: age, mayBeOutdated: age !== null && age > 30, note: 'Revocations published after this package are not known to this Home until a newer package is imported.' }
  }
  const LANG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/

  // Whether cultural experiences exist on this Home right now (404 exactly like everything else when off or withheld).
  app.get('/cultural/status', { preHandler: requireAuth }, async (_req, reply) => {
    const ctx = ctxOf()
    if (!ctx) return notFound(reply)
    return ok({ available: true, attribution: ctx.attribution, source: sourceOf(ctx), outbound: outboundOf(ctx), pathways: listPathways(ctx).length })
  })

  app.get('/cultural/pathways', { preHandler: requireAuth }, async (_req, reply) => {
    const ctx = ctxOf()
    if (!ctx) return notFound(reply)
    return ok({ pathways: listPathways(ctx), attribution: ctx.attribution, source: sourceOf(ctx), outbound: outboundOf(ctx) })
  })

  app.get<{ Params: { pathwayId: string } }>('/cultural/pathways/:pathwayId', { preHandler: requireAuth }, async (req, reply) => {
    if (!ID.test(req.params.pathwayId)) return notFound(reply)
    const ctx = ctxOf()
    if (!ctx) return notFound(reply)
    const viewable = await getViewableLibraryIds(req.user!, db)
    const p = pathwayFor(db, ctx, memberScope(db, ctx, viewable), req.params.pathwayId, req.user!.id)
    if (!p) return notFound(reply)
    const ids = [...new Set(p.steps.flatMap((s) => (s.type === 'work' ? s.availability.items : [])))]
    const items = await buildItemCards(db, ids, req.user!.id, opts.baseUrl ?? null, localNodeId)
    return ok({ ...p, items, attribution: ctx.attribution, source: sourceOf(ctx), outbound: outboundOf(ctx) })
  })

  // The "Cultural context" tab for one of the member's own titles (404 when it has no live link, or is not theirs to see).
  app.get<{ Params: { itemId: string }; Querystring: { lang?: string } }>('/cultural/items/:itemId/context', { preHandler: requireAuth }, async (req, reply) => {
    const ctx = ctxOf()
    if (!ctx) return notFound(reply)
    const viewable = await getViewableLibraryIds(req.user!, db)
    if (!visibleItemIds(db, [req.params.itemId], viewable).has(req.params.itemId)) return notFound(reply)
    const lang = typeof req.query.lang === 'string' && LANG.test(req.query.lang) ? req.query.lang : null
    const c = contextForItem(ctx, memberScope(db, ctx, viewable), req.params.itemId, lang)
    if (!c) return notFound(reply)
    return ok({ ...c, canReviewLink: req.user!.role === 'admin', attribution: ctx.attribution, source: sourceOf(ctx), outbound: outboundOf(ctx) })
  })

  app.get<{ Params: { entityId: string } }>('/cultural/entities/:entityId', { preHandler: requireAuth }, async (req, reply) => {
    if (!ID.test(req.params.entityId)) return notFound(reply)
    const ctx = ctxOf()
    if (!ctx) return notFound(reply)
    const viewable = await getViewableLibraryIds(req.user!, db)
    const e = entityFor(ctx, memberScope(db, ctx, viewable), req.params.entityId)
    if (!e) return notFound(reply)
    const ids = [...new Set(e.works.flatMap((w) => w.availability.items))]
    const items = await buildItemCards(db, ids, req.user!.id, opts.baseUrl ?? null, localNodeId)
    return ok({ ...e, items, attribution: ctx.attribution, source: sourceOf(ctx), outbound: outboundOf(ctx) })
  })

  // The member's own switch: "Use the publisher's context in suggestions". Off removes published reasons immediately.
  app.get('/cultural/preferences', { preHandler: requireAuth }, async (req, reply) => {
    if (!ctxOf()) return notFound(reply)
    return ok({ useInSuggestions: usesCultureInSuggestions(db, req.user!.id) })
  })
  app.put<{ Body: { useInSuggestions?: unknown } }>('/cultural/preferences', { preHandler: requireAuth }, async (req, reply) => {
    if (!ctxOf()) return notFound(reply)
    if (typeof req.body?.useInSuggestions !== 'boolean') { reply.status(400); return err('useInSuggestions must be true or false') }
    setUsesCultureInSuggestions(db, req.user!.id, req.body.useInSuggestions, new Date().toISOString())
    return ok({ useInSuggestions: req.body.useInSuggestions })
  })
}
