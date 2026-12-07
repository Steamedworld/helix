import type { FastifyInstance, FastifyReply } from 'fastify'
import { eq } from 'drizzle-orm'
import { mediaItems } from '../db/schema'
import { ok, err } from '../lib/response'
import type { DrizzleDB } from '../db/client'
import { makeRequireAuth, makeRequireAdmin, type AuthUser } from '../middleware/auth'
import { canViewLibrary, getViewableLibraryIds } from '../lib/permissions'
import { searchLibrary, listGenres, listSearchProviders, BROWSE_KINDS, SORTS, type SearchRequest, type BrowseKind, type SortKey } from '../services/library/search'
import { buildItemCards } from '../services/library/itemCards'
import { unifyIds } from '../services/library/unify'
import { resolveSources } from '../services/library/sources'
import { planFailover } from '../services/library/failover'
import {
  listCollections, getCollectionFor, createCollection, updateCollection, deleteCollection,
  addCollectionItem, removeCollectionItem, reorderCollection, collectionItemIds, collectionsContaining,
  canEditCollection, CollectionError, type Collection,
} from '../services/library/collections'
import { editMetadata, getGenres, getPeople, parseLockedFields, MetadataEditError } from '../services/library/metadataStore'
import { rebuildSearchIndex } from '../services/library/searchIndex'
import { SEARCH_MODES, type SearchMode } from '../services/intel/search'
import { similarTitles } from '../services/intel/similar'
import { getIntelRuntime } from '../services/intel/runtime'
import { makeScope } from '../services/intel/scope'
import { Gate } from '../services/intel/guard'
import { classifyIntent, runInterpreted, applyEdits, chipsFor, type Adjust, type IntentResult, type InterpretedResult } from '../services/intel/nlSearch'
import { planIsEmpty } from '../services/intel/ask/planner'

/**
 * Living library API: search/browse, genres, collections, credits and metadata edits.
 * Every list is scoped to the viewer's permitted libraries.
 */

const MAX_LIMIT = 100

function intParam(v: unknown, min: number, max: number): number | undefined {
  if (v === undefined || v === '') return undefined
  const n = Number(v)
  if (!Number.isInteger(n) || n < min || n > max) throw new Error('invalid')
  return n
}

function listParam(v: unknown): string[] | undefined {
  if (v === undefined || v === '') return undefined
  const arr = Array.isArray(v) ? v : String(v).split(',')
  const out = arr.map((x) => String(x).trim()).filter(Boolean)
  return out.length ? out.slice(0, 10) : undefined
}

/** Chip ids the member removed from an interpreted search: repeated or '|'-separated, bounded. */
function dropParam(v: unknown): string[] {
  if (v === undefined || v === '') return []
  const arr = (Array.isArray(v) ? v : [v]).flatMap((x) => String(x).split('|'))
  return arr.map((x) => x.trim().slice(0, 140)).filter(Boolean).slice(0, 20)
}

function collectionError(reply: FastifyReply, e: unknown) {
  if (e instanceof CollectionError) {
    reply.status(e.code === 'not_found' ? 404 : e.code === 'forbidden' ? 403 : 400)
    return err(e.message)
  }
  throw e
}

function serializeCollection(c: Collection, user: AuthUser, itemCount?: number) {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    kind: c.kind,
    visibility: c.visibility,
    rules: (c.kind === 'smart' || c.kind === 'intelligent') && c.rules_json ? JSON.parse(c.rules_json) : null,
    editable: canEditCollection(user, c),
    updatedAt: c.updated_at,
    ...(itemCount !== undefined ? { itemCount } : {}),
  }
}

export async function libraryExperienceRoutes(
  app: FastifyInstance,
  opts: { db: DrizzleDB; localNodeId: string; baseUrl?: string | null; dataDir?: string }
) {
  const { db, localNodeId } = opts
  const dataDir = opts.dataDir ?? './data'
  const baseUrl = opts.baseUrl ?? null
  const requireAuth = makeRequireAuth(db)
  const requireAdmin = makeRequireAdmin(db)
  // Interpreted search is bounded like Ask Helix: overload falls back to word search instead of queueing.
  const interpretGate = new Gate(2, 6)

  // GET /search — free-text search (q) or filtered browse (no q)
  app.get<{ Querystring: Record<string, string | undefined> }>('/search', { preHandler: requireAuth }, async (req, reply) => {
    const user = req.user!
    const qs = req.query
    let parsed: SearchRequest
    try {
      const kinds = listParam(qs.kind)
      if (kinds && kinds.some((k) => !(BROWSE_KINDS as readonly string[]).includes(k))) throw new Error('invalid')
      const sort = qs.sort
      if (sort !== undefined && !(SORTS as readonly string[]).includes(sort)) throw new Error('invalid')
      const q = qs.q?.slice(0, 200)
      if (qs.mode !== undefined && !(SEARCH_MODES as readonly string[]).includes(qs.mode)) throw new Error('invalid')
      parsed = {
        mode: qs.mode as SearchMode | undefined,
        explain: qs.explain === '1' || qs.explain === 'true' ? true : undefined,
        query: q,
        kinds: kinds as BrowseKind[] | undefined,
        genres: listParam(qs.genre),
        person: qs.person?.trim().slice(0, 128) || undefined,
        yearFrom: intParam(qs.year_from, 1870, 2200),
        yearTo: intParam(qs.year_to, 1870, 2200),
        libraryIds: listParam(qs.library_id),
        unwatched: qs.unwatched === 'true' ? true : undefined,
        sort: (sort as SortKey | undefined) ?? (q ? 'relevance' : 'title'),
        limit: intParam(qs.limit, 1, MAX_LIMIT) ?? 40,
        offset: intParam(qs.offset, 0, 100000) ?? 0,
        viewableLibraryIds: await getViewableLibraryIds(user, db),
        userId: user.id,
      }
    } catch {
      reply.status(400)
      return err('Invalid search parameters')
    }
    // Interpreted search: opt-in per request (`interpret=1`, sent by search screens that can show what was understood),
    // only with Helix Intelligence on, a free-text query, relevance order and no explicit filters other than Films/Series
    // (the filter UI already says exactly what it wants). Without it, search is unchanged for every other client.
    let adjust: Adjust = {}
    let removed: string[] = []
    try {
      removed = dropParam(qs.drop)
      adjust = { yearFrom: intParam(qs.nl_year_from, 1870, 2200), yearTo: intParam(qs.nl_year_to, 1870, 2200), maxMinutes: intParam(qs.nl_max_minutes, 10, 600), minMinutes: intParam(qs.nl_min_minutes, 10, 600) }
    } catch {
      reply.status(400)
      return err('Invalid search parameters')
    }
    const wantsInterpret = (qs.interpret === '1' || qs.interpret === 'true') && !!parsed.query?.trim() && (parsed.sort ?? 'relevance') === 'relevance'
      && (!parsed.kinds || parsed.kinds.every((k) => k === 'movie' || k === 'show')) && !parsed.genres && !parsed.person && parsed.yearFrom === undefined && parsed.yearTo === undefined && !parsed.unwatched
    let extra: Record<string, unknown> = {}
    if (wantsInterpret && getIntelRuntime(db).settings.enabled) {
      const viewable = parsed.viewableLibraryIds
      const narrowed = parsed.libraryIds?.length ? (viewable === null ? parsed.libraryIds : viewable.filter((id) => parsed.libraryIds!.includes(id))) : viewable
      const scope = makeScope(narrowed)
      let intent: IntentResult | null = null
      let run: InterpretedResult | null = null
      let busy = false
      try {
        await interpretGate.run(async () => {
          intent = classifyIntent(db, scope, parsed.query!)
          if (intent.intent === 'discovery' && intent.plan && !planIsEmpty(applyEdits(intent.plan, removed, adjust))) {
            run = await runInterpreted(db, scope, user.id, intent.plan, removed, adjust, { limit: Math.min(parsed.limit, 60), offset: parsed.offset }, parsed.kinds?.length === 1 ? (parsed.kinds[0] as 'movie' | 'show') : undefined, { semantic: parsed.mode === 'hybrid' || parsed.mode === 'semantic', queryText: parsed.query })
          }
        })
      } catch { busy = true }
      const ir = intent as IntentResult | null
      const rr = run as InterpretedResult | null
      if (rr) {
        const unified = unifyIds(db, rr.ids, localNodeId, narrowed)
        const cards = await buildItemCards(db, unified.ids, user.id, baseUrl, localNodeId, unified.alsoOn)
        const reasonsByCard = new Map<string, unknown>()
        for (const [id, why] of rr.reasons) { const c = unified.repOf.get(id) ?? id; if (!reasonsByCard.has(c)) reasonsByCard.set(c, why) }
        const items = cards.map((c) => ({ ...c, reasons: reasonsByCard.get(c.id) ?? [] }))
        return ok({ items, total: rr.total, providers: ['planner', ...(rr.usedText ? ['lexical'] : []), ...(rr.usedSemantic ? ['semantic'] : [])], intent: 'discovery', interpretation: rr.interpretation, ...(rr.degraded !== undefined ? { degraded: rr.degraded } : {}) })
      }
      // known title, a person's name, plain words, or every chip removed: ordinary word search below, with the reason
      extra = { intent: busy || ir?.intent === 'discovery' ? 'lexical' : (ir?.intent ?? 'lexical'), ...(busy ? { interpretDegraded: 'busy' } : {}) }
      if (!busy && ir?.intent === 'discovery' && ir.plan) {
        // every condition was removed: say so, and keep the removed chips so they can be put back
        extra.interpretation = { intent: 'discovery', summary: 'Every condition was removed, so these results match your words.', understood: [], removed: chipsFor(ir.plan).map((c) => c.id).filter((id) => removed.includes(id)), unsupported: ir.plan.unsupported, notices: [], relaxations: [] }
      }
    }
    const result = await searchLibrary(db, parsed)
    // Unified Home: one card per title across this Home and Trusted Homes.
    const unified = unifyIds(db, result.ids, localNodeId, parsed.viewableLibraryIds)
    const cards = await buildItemCards(db, unified.ids, user.id, baseUrl, localNodeId, unified.alsoOn)
    let items: Array<(typeof cards)[number] & { why?: unknown }> = cards
    if (result.why) {
      // A hit may be represented by another Home's copy of the same title: carry the explanation to the card shown.
      const byCard: Record<string, unknown> = {}
      for (const [id, w] of Object.entries(result.why)) byCard[unified.repOf.get(id) ?? id] = byCard[unified.repOf.get(id) ?? id] ?? w
      items = cards.map((c) => (byCard[c.id] ? { ...c, why: byCard[c.id] } : c))
    }
    return ok({ items, total: result.total, providers: result.providers, ...extra, ...(result.degraded !== undefined ? { degraded: result.degraded } : {}) })
  })

  // GET /discover/capabilities — what discovery the member's search may use right now (no admin or provider detail)
  app.get('/discover/capabilities', { preHandler: requireAuth }, async () => {
    const rt = getIntelRuntime(db)
    const semantic = rt.semanticAvailable
    return ok({ mode: !rt.settings.enabled ? 'lexical' : semantic ? 'hybrid' : 'strong', semantic, similar: true, constellations: rt.settings.enabled, curator: rt.settings.enabled, ask: rt.settings.enabled })
  })

  // GET /discover/similar/:id — titles like this one, inside the viewer's libraries only
  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>('/discover/similar/:id', { preHandler: requireAuth }, async (req, reply) => {
    const user = req.user!
    let limit = 12
    try { limit = intParam(req.query.limit, 1, 40) ?? 12 } catch { reply.status(400); return err('Invalid limit') }
    const viewable = await getViewableLibraryIds(user, db)
    const hits = await similarTitles(db, makeScope(viewable), req.params.id, limit * 3)
    // A title the viewer cannot see is reported exactly like a missing one.
    if (hits === null) { reply.status(404); return err('Media item not found') }
    const unified = unifyIds(db, hits.map((h) => h.mediaItemId), localNodeId, viewable)
    const keep = new Set(unified.ids.slice(0, limit))
    const cards = await buildItemCards(db, [...keep], user.id, baseUrl, localNodeId, unified.alsoOn)
    const byId = new Map(cards.map((c) => [c.id, c]))
    const meta = new Map(hits.map((h) => [unified.repOf.get(h.mediaItemId) ?? h.mediaItemId, h]))
    const items = unified.ids.slice(0, limit).map((id) => {
      const c = byId.get(id)
      const h = meta.get(id)
      return c && h ? { ...c, why: { method: h.method, similarity: h.score, ...(h.shared ? { shared: h.shared } : {}) } } : null
    }).filter(Boolean)
    return ok({ items, method: hits[0]?.method ?? null })
  })

  // GET /media/:id/sources — every copy of this title the viewer may play, and the one Helix would use
  // ?live=1 asks the candidate Homes right now (bounded, cached); without it nothing touches the network.
  app.get<{ Params: { id: string }; Querystring: { live?: string } }>('/media/:id/sources', { preHandler: requireAuth }, async (req, reply) => {
    const result = await resolveSources(db, req.user!, req.params.id, localNodeId, req.query.live === '1' ? { live: { dataDir } } : undefined)
    if (!result) { reply.status(404); return err('Media item not found') }
    return ok(result)
  })

  // POST /media/:id/failover — a copy stopped playing: where can this viewer continue, safely?
  // Writes nothing (progress is saved only by playback that actually happens). Body: positionSeconds,
  // failedItemIds?, intent?, audioLanguage?, subtitleLanguage?
  app.post<{ Params: { id: string }; Body: { positionSeconds?: unknown; failedItemIds?: unknown; intent?: unknown; audioLanguage?: unknown; subtitleLanguage?: unknown } }>(
    '/media/:id/failover', { preHandler: requireAuth }, async (req, reply) => {
      const b = req.body ?? {}
      const position = typeof b.positionSeconds === 'number' && Number.isFinite(b.positionSeconds) ? b.positionSeconds : NaN
      if (Number.isNaN(position) || position < 0) { reply.status(400); return err('positionSeconds must be a non-negative number') }
      const plan = await planFailover(db, req.user!, req.params.id, localNodeId, dataDir, {
        positionSeconds: position,
        failedItemIds: Array.isArray(b.failedItemIds) ? b.failedItemIds.filter((x): x is string => typeof x === 'string') : [],
        intent: b.intent === 'recovery_check' ? 'recovery_check' : 'interrupted',
        audioLanguage: typeof b.audioLanguage === 'string' ? b.audioLanguage : null,
        subtitleLanguage: typeof b.subtitleLanguage === 'string' ? b.subtitleLanguage : null,
      })
      if (!plan) { reply.status(404); return err('Media item not found') }
      return ok(plan)
    })

  // GET /genres — genres present in the viewer's libraries
  app.get('/genres', { preHandler: requireAuth }, async (req) => {
    const user = req.user!
    return ok(listGenres(db, await getViewableLibraryIds(user, db)))
  })

  // GET /search/providers — which search providers are active (lexical + extensions)
  app.get('/search/providers', { preHandler: requireAuth }, async () => ok({ providers: listSearchProviders() }))

  // POST /admin/search/rebuild — rebuild the derived search index
  app.post('/admin/search/rebuild', { preHandler: requireAdmin }, async () => ok({ indexed: rebuildSearchIndex(db) }))

  // ── Collections ────────────────────────────────────────────────────────────
  app.get('/collections', { preHandler: requireAuth }, async (req) => {
    const user = req.user!
    const list = await listCollections(db, user)
    const out = []
    for (const c of list) {
      const { total } = await collectionItemIds(db, user, c, 0, 0)
      out.push(serializeCollection(c, user, total))
    }
    return ok(out)
  })

  app.post<{ Body: Record<string, unknown> }>('/collections', { preHandler: requireAuth }, async (req, reply) => {
    const user = req.user!
    try {
      const c = await createCollection(db, user, req.body ?? {})
      reply.status(201)
      return ok(serializeCollection(c, user, 0))
    } catch (e) { return collectionError(reply, e) }
  })

  app.get<{ Params: { id: string }; Querystring: { limit?: string; offset?: string } }>('/collections/:id', { preHandler: requireAuth }, async (req, reply) => {
    const user = req.user!
    try {
      const c = await getCollectionFor(db, user, req.params.id)
      let limit = 60
      let offset = 0
      try {
        limit = intParam(req.query.limit, 1, 200) ?? 60
        offset = intParam(req.query.offset, 0, 100000) ?? 0
      } catch {
        reply.status(400)
        return err('Invalid paging parameters')
      }
      const { ids, total } = await collectionItemIds(db, user, c, limit, offset)
      const items = await buildItemCards(db, ids, user.id, baseUrl, localNodeId)
      return ok({ ...serializeCollection(c, user, total), items })
    } catch (e) { return collectionError(reply, e) }
  })

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>('/collections/:id', { preHandler: requireAuth }, async (req, reply) => {
    const user = req.user!
    try {
      const c = await updateCollection(db, user, req.params.id, req.body ?? {})
      return ok(serializeCollection(c, user))
    } catch (e) { return collectionError(reply, e) }
  })

  app.delete<{ Params: { id: string } }>('/collections/:id', { preHandler: requireAuth }, async (req, reply) => {
    try {
      await deleteCollection(db, req.user!, req.params.id)
      return ok({ deleted: true })
    } catch (e) { return collectionError(reply, e) }
  })

  app.post<{ Params: { id: string }; Body: { media_item_id?: string } }>('/collections/:id/items', { preHandler: requireAuth }, async (req, reply) => {
    try {
      await addCollectionItem(db, req.user!, req.params.id, String(req.body?.media_item_id ?? ''))
      return ok({ added: true })
    } catch (e) { return collectionError(reply, e) }
  })

  app.delete<{ Params: { id: string; itemId: string } }>('/collections/:id/items/:itemId', { preHandler: requireAuth }, async (req, reply) => {
    try {
      await removeCollectionItem(db, req.user!, req.params.id, req.params.itemId)
      return ok({ removed: true })
    } catch (e) { return collectionError(reply, e) }
  })

  app.put<{ Params: { id: string }; Body: { order?: unknown } }>('/collections/:id/order', { preHandler: requireAuth }, async (req, reply) => {
    try {
      await reorderCollection(db, req.user!, req.params.id, req.body?.order)
      return ok({ reordered: true })
    } catch (e) { return collectionError(reply, e) }
  })

  // ── Per-item library data ──────────────────────────────────────────────────
  async function visibleItem(user: AuthUser, itemId: string) {
    const [item] = await db.select({ id: mediaItems.id, library_id: mediaItems.library_id, locked_fields: mediaItems.locked_fields })
      .from(mediaItems).where(eq(mediaItems.id, itemId))
    if (!item) return null
    const can = await canViewLibrary(user, item.library_id, db)
    return can ? item : null
  }

  // GET /media/:id/credits — genres and people (+ locked fields for admins)
  app.get<{ Params: { id: string } }>('/media/:id/credits', { preHandler: requireAuth }, async (req, reply) => {
    const user = req.user!
    const item = await visibleItem(user, req.params.id)
    if (!item) {
      reply.status(404)
      return err('Media item not found')
    }
    return ok({
      genres: await getGenres(db, item.id),
      people: await getPeople(db, item.id),
      ...(user.role === 'admin' ? { lockedFields: parseLockedFields(item.locked_fields) } : {}),
    })
  })

  // GET /media/:id/collections — the viewer's editable manual collections and membership
  app.get<{ Params: { id: string } }>('/media/:id/collections', { preHandler: requireAuth }, async (req, reply) => {
    const user = req.user!
    const item = await visibleItem(user, req.params.id)
    if (!item) {
      reply.status(404)
      return err('Media item not found')
    }
    return ok(await collectionsContaining(db, user, item.id))
  })

  // PATCH /media/:id/metadata — manual edit (admin). Edited fields become locked.
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>('/media/:id/metadata', { preHandler: requireAdmin }, async (req, reply) => {
    try {
      const lockedFields = await editMetadata(db, req.params.id, req.body ?? {})
      return ok({ lockedFields, genres: await getGenres(db, req.params.id), people: await getPeople(db, req.params.id) })
    } catch (e) {
      if (e instanceof MetadataEditError) {
        reply.status(e.code === 'not_found' ? 404 : 400)
        return err(e.message)
      }
      throw e
    }
  })
}
