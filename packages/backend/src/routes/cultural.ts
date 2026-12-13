import type { FastifyInstance } from 'fastify'
import { ok, err } from '../lib/response'
import type { DrizzleDB } from '../db/client'
import { makeRequireAuth } from '../middleware/auth'
import { getViewableLibraryIds } from '../lib/permissions'
import { buildItemCards } from '../services/library/itemCards'
import { availableCopies, culturalContext, publicWork, visibleItemIds } from '../services/cultural/member'
import { resolveWork } from '../services/cultural/mapping'

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * Wave XI-B member read API (no screens in this wave). When the Cultural Bridge is off, or culture is withheld, every route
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
}
