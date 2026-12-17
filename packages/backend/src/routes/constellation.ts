import type { FastifyInstance } from 'fastify'
import { ok, err } from '../lib/response'
import type { DrizzleDB } from '../db/client'
import { makeRequireAuth } from '../middleware/auth'
import { getViewableLibraryIds } from '../lib/permissions'
import { buildItemCards } from '../services/library/itemCards'
import { unifyIds } from '../services/library/unify'
import { makeScope } from '../services/intel/scope'
import { getIntelRuntime } from '../services/intel/runtime'
import { constellationCached, listThemes, warmScope, type FocusRef, type Relation, type GraphEdge } from '../services/intel/constellation'
import { culturalContext, culturalEdgesFor } from '../services/cultural/member'
import { culturalNodesFor, memberScope } from '../services/cultural/experience'

const RELATIONS: Relation[] = ['theme', 'creator', 'shared_theme', 'shared_creator', 'collaboration', 'similar', 'contrast', 'co_theme']

/** Parse `title:<id>`, `theme:<id>` or `creator:<name>`. */
export function parseFocus(raw: unknown): FocusRef | null {
  if (typeof raw !== 'string') return null
  const i = raw.indexOf(':')
  if (i < 1) return null
  const type = raw.slice(0, i)
  const v = raw.slice(i + 1).trim()
  if (!v || v.length > 200) return null
  if (type === 'title' || type === 'theme') return { type, id: v }
  if (type === 'creator') return { type, name: v }
  return null
}

/**
 * Media Constellations, member-facing. Everything is computed inside the member's authorised libraries;
 * a title the member cannot see is reported exactly like a missing one.
 */
export async function constellationRoutes(app: FastifyInstance, opts: { db: DrizzleDB; localNodeId: string; baseUrl?: string | null; dataDir?: string }) {
  const { db, localNodeId } = opts
  const baseUrl = opts.baseUrl ?? null
  const requireAuth = makeRequireAuth(db)
  const enabled = () => getIntelRuntime(db).settings.enabled

  app.get('/discover/themes', { preHandler: requireAuth }, async (req, reply) => {
    if (!enabled()) { reply.status(404); return err('Constellations are not enabled') }
    const scope = makeScope(await getViewableLibraryIds(req.user!, db))
    await warmScope(db, scope)
    return ok({ themes: listThemes(db, scope) })
  })

  app.get<{ Querystring: { focus?: string; relations?: string } }>('/discover/constellation', { preHandler: requireAuth }, async (req, reply) => {
    if (!enabled()) { reply.status(404); return err('Constellations are not enabled') }
    const focus = parseFocus(req.query.focus)
    if (!focus) { reply.status(400); return err('focus must be title:<id>, theme:<id> or creator:<name>') }
    let relations: Relation[] | undefined
    if (req.query.relations) {
      relations = req.query.relations.split(',').map((x) => x.trim()).filter(Boolean) as Relation[]
      if (relations.length > RELATIONS.length || relations.some((r) => !RELATIONS.includes(r))) { reply.status(400); return err('Unknown relation filter') }
    }
    const user = req.user!
    const viewable = await getViewableLibraryIds(user, db)
    const { result } = await constellationCached(db, makeScope(viewable), user.id, focus, relations)
    if (!result) { reply.status(404); return err('Not found') }

    // One title once: collapse copies held by several Homes, then remap edges onto the representative.
    const titleIds = result.nodes.filter((n) => n.type === 'title').map((n) => n.id)
    const unified = unifyIds(db, titleIds, localNodeId, viewable)
    const rep = (id: string) => unified.repOf.get(id) ?? id
    const nodes = new Map<string, (typeof result.nodes)[number]>()
    for (const n of result.nodes) { const id = n.type === 'title' ? rep(n.id) : n.id; if (!nodes.has(id)) nodes.set(id, { ...n, id }) }
    const edges = new Map<string, GraphEdge>()
    for (const e of result.edges) {
      const from = nodes.has(e.from) || e.from.includes(':') ? e.from : rep(e.from)
      const to = e.to.includes(':') ? e.to : rep(e.to)
      const f = from.includes(':') ? from : rep(from)
      if (f === to) continue
      const id = `${e.relation}:${f}:${to}`
      if (!edges.has(id)) edges.set(id, { ...e, id, from: f, to })
    }
    const keepIds = [...nodes.values()].filter((n) => n.type === 'title').map((n) => n.id)
    const cards = await buildItemCards(db, keepIds, user.id, baseUrl, localNodeId, unified.alsoOn)
    // Wave XI-B: cultural relationships travel in their own additive field, never mixed into `edges` or their scores. The
    // field is absent while the Cultural Bridge is off or withheld, so the response is then exactly the Wave IX one.
    const cctx = opts.dataDir ? culturalContext({ db, dataDir: opts.dataDir, now: () => new Date() }) : null
    let cultural = {}
    if (cctx) {
      const repOf = (id: string) => unifyIds(db, [id], localNodeId, viewable).repOf.get(id) ?? id
      const inner = culturalEdgesFor(db, cctx, new Set(keepIds), viewable, repOf)
      // Wave XI-D: public works outside the member's libraries, connected to a title on the map. Plain nodes, no Helix card.
      const ms = memberScope(db, cctx, viewable)
      const nodeWorks = new Map<string, string[]>()
      for (const [work, items] of ms.linked) {
        const ns = [...new Set(items.map((i) => (keepIds.includes(i) ? i : repOf(i))).filter((n) => keepIds.includes(n)))]
        if (ns.length) nodeWorks.set(work, ns)
      }
      const outer = culturalNodesFor(cctx, ms, nodeWorks)
      cultural = { culturalEdges: [...inner, ...outer.edges].sort((a, b) => a.id.localeCompare(b.id)), culturalNodes: outer.nodes }
    }
    return ok({ ...result, focus: nodes.get(rep(result.focus.id)) ?? result.focus, nodes: [...nodes.values()], edges: [...edges.values()], items: cards, ...cultural })
  })
}
