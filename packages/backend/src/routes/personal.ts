import type { FastifyInstance, FastifyReply } from 'fastify'
import { ok, err } from '../lib/response'
import type { DrizzleDB } from '../db/client'
import { makeRequireAuth } from '../middleware/auth'
import { getViewableLibraryIds } from '../lib/permissions'
import { buildItemCards } from '../services/library/itemCards'
import { buildHomeFeed } from '../services/viewer/homeFeed'
import { addToWatchlist, removeFromWatchlist, isOnWatchlist, watchlistIds, WatchlistError } from '../services/viewer/watchlist'
import { historyIds, removeFromHistory } from '../services/viewer/history'
import { recommend } from '../services/viewer/recommendations'
import { getPreferences } from '../services/viewer/preferences'
import '../services/viewer/personalPreferences'

/**
 * Personal experience API. Every route acts on the signed-in member only; there is
 * deliberately no way to address another member's Home, watchlist or history.
 */

function paging(q: { limit?: string; offset?: string }, max: number): { limit: number; offset: number } | null {
  const limit = q.limit === undefined ? 50 : Number(q.limit)
  const offset = q.offset === undefined ? 0 : Number(q.offset)
  if (!Number.isInteger(limit) || limit < 1 || limit > max || !Number.isInteger(offset) || offset < 0) return null
  return { limit, offset }
}

function watchlistError(reply: FastifyReply, e: unknown) {
  if (e instanceof WatchlistError) {
    reply.status(e.code === 'not_found' ? 404 : 400)
    return err(e.message)
  }
  throw e
}

export async function personalRoutes(app: FastifyInstance, opts: { db: DrizzleDB; localNodeId: string; baseUrl?: string | null }) {
  const { db, localNodeId } = opts
  const baseUrl = opts.baseUrl ?? null
  const requireAuth = makeRequireAuth(db)

  app.get('/home', { preHandler: requireAuth }, async (req) => ok(await buildHomeFeed(db, req.user!, baseUrl, localNodeId)))

  app.get<{ Querystring: { limit?: string; offset?: string } }>('/me/watchlist', { preHandler: requireAuth }, async (req, reply) => {
    const p = paging(req.query, 200)
    if (!p) { reply.status(400); return err('Invalid paging parameters') }
    const { ids, total } = await watchlistIds(db, req.user!, p.limit, p.offset)
    return ok({ items: await buildItemCards(db, ids, req.user!.id, baseUrl, localNodeId), total })
  })

  app.get<{ Params: { id: string } }>('/me/watchlist/:id', { preHandler: requireAuth }, async (req) =>
    ok({ onWatchlist: await isOnWatchlist(db, req.user!, req.params.id) }))

  app.put<{ Params: { id: string } }>('/me/watchlist/:id', { preHandler: requireAuth }, async (req, reply) => {
    try {
      await addToWatchlist(db, req.user!, req.params.id)
      return ok({ onWatchlist: true })
    } catch (e) { return watchlistError(reply, e) }
  })

  app.delete<{ Params: { id: string } }>('/me/watchlist/:id', { preHandler: requireAuth }, async (req) => {
    await removeFromWatchlist(db, req.user!, req.params.id)
    return ok({ onWatchlist: false })
  })

  app.get<{ Querystring: { limit?: string; offset?: string } }>('/me/history', { preHandler: requireAuth }, async (req, reply) => {
    const p = paging(req.query, 200)
    if (!p) { reply.status(400); return err('Invalid paging parameters') }
    const { ids, total } = await historyIds(db, req.user!, p.limit, p.offset)
    return ok({ items: await buildItemCards(db, ids, req.user!.id, baseUrl, localNodeId), total })
  })

  app.delete<{ Params: { id: string } }>('/me/history/:id', { preHandler: requireAuth }, async (req, reply) => {
    const removed = await removeFromHistory(db, req.user!, req.params.id)
    if (!removed) { reply.status(404); return err('Not in your history') }
    return ok({ removed: true })
  })

  app.get<{ Querystring: { seed?: string; limit?: string } }>('/me/recommendations', { preHandler: requireAuth }, async (req, reply) => {
    const user = req.user!
    const limit = req.query.limit === undefined ? 20 : Number(req.query.limit)
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) { reply.status(400); return err('Invalid limit') }
    const prefs = (await getPreferences(db, user.id)) as unknown as { recommendationsEnabled?: boolean }
    if (prefs.recommendationsEnabled === false) return ok({ items: [], reasons: {}, enabled: false })
    const recs = recommend(db, { userId: user.id, viewableLibraryIds: await getViewableLibraryIds(user, db), seedId: req.query.seed, limit })
    const items = await buildItemCards(db, recs.map((r) => r.mediaItemId), user.id, baseUrl, localNodeId)
    const reasons = Object.fromEntries(recs.map((r) => [r.mediaItemId, r.reason.kind === 'because' ? `Because you watched ${r.reason.seedTitle}` : `More ${r.reason.genre}`]))
    return ok({ items, reasons, enabled: true })
  })
}
