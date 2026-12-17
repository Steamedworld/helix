import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import type { Rec } from './contract'
import { activeCulturalView, type BridgeCtx } from './bridge'
import { indexView, itemWorkMap, resolveWork, workFamily, type WorkIndex } from './mapping'

/**
 * Wave XI-B member-side resolution. Public cultural knowledge (what the signed package says about a work) is kept apart
 * from private availability (which of this member's authorised copies are linked to it). Availability is computed only
 * inside the requesting member's current library scope, at request time, with no shared cache: the answer for a member
 * is the same whether or not a copy they cannot see exists. Nothing here grants, widens or caches any permission, and
 * nothing is sent anywhere.
 */
export interface CulturalContext { ix: WorkIndex; itemWork: Map<string, string>; generation: number; asOf: string | null; attribution: Rec }

/** null whenever the Bridge is off or culture is withheld (expired, reconciliation required, nothing imported). */
export function culturalContext(c: BridgeCtx): CulturalContext | null {
  const a = activeCulturalView(c)
  if (!a.view) return null
  const ix = indexView(a.view)
  return { ix, itemWork: itemWorkMap(c.db, ix), generation: a.view.generation, asOf: a.availability.freshness?.asOfPublishedAt ?? null, attribution: a.view.attribution as Rec }
}

/** Ids among `ids` that sit in a library the member may view (`viewable` null = administrator, every library). */
export function visibleItemIds(db: DrizzleDB, ids: string[], viewable: string[] | null): Set<string> {
  if (ids.length === 0) return new Set()
  if (viewable !== null && viewable.length === 0) return new Set()
  const rows = db.all<{ id: string }>(sql`SELECT id FROM media_items WHERE id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
    ${viewable === null ? sql`` : sql`AND library_id IN (${sql.join(viewable.map((l) => sql`${l}`), sql`, `)})`}`)
  return new Set(rows.map((r) => r.id))
}

/** What the package says about a work, without any availability. Only fields that survived the ledger and rights policy. */
export function publicWork(ctx: CulturalContext, workId: string): Rec | null {
  const w = ctx.ix.works.get(workId)
  if (!w) return null
  const v = ctx.ix.view
  const titleOf = (id: string) => (ctx.ix.works.get(id)?.title as string | undefined) ?? null
  const relations = v.records.relationships
    .filter((r) => (r.subjectId === workId && ctx.ix.works.has(r.objectId as string)) || (r.objectId === workId && ctx.ix.works.has(r.subjectId as string)))
    .map((r) => ({ predicate: r.predicate as string, direction: r.subjectId === workId ? 'outgoing' : 'incoming', workId: (r.subjectId === workId ? r.objectId : r.subjectId) as string, title: titleOf((r.subjectId === workId ? r.objectId : r.subjectId) as string) }))
    .sort((a, b) => a.predicate.localeCompare(b.predicate) || a.workId.localeCompare(b.workId))
  return {
    id: workId, title: w.title, ...(w.originalTitle ? { originalTitle: w.originalTitle } : {}), ...(typeof w.year === 'number' ? { year: w.year } : {}),
    format: (w.workType as Rec).format, family: workFamily(w), ...(w.summary ? { summary: w.summary } : {}),
    alternateTitles: v.records['alternate-titles'].filter((a) => a.workId === workId).map((a) => ({ text: a.text, aliasType: a.aliasType, ...(a.language ? { language: a.language } : {}) })),
    relations,
  }
}

/** The member's own authorised copies linked to a work. Hidden libraries contribute nothing, not even a count. */
export function availableCopies(db: DrizzleDB, ctx: CulturalContext, workId: string, viewable: string[] | null): string[] {
  const mapped = [...ctx.itemWork].filter(([, w]) => w === workId).map(([i]) => i)
  const vis = visibleItemIds(db, mapped, viewable)
  return mapped.filter((i) => vis.has(i)).sort()
}

const EDGE_PREDICATES = new Set(['REMAKE_OF', 'ADAPTED_FROM', 'ADAPTED_INTO', 'SPIRITUAL_SUCCESSOR_TO', 'TRANSLATED_FROM', 'INFLUENCED_BY', 'RESPONDS_TO', 'REFERENCES', 'CONTRASTS_WITH'])
export interface CulturalEdge { id: string; from: string; to: string; relation: string; provenance: 'cultural'; workIds: { from: string; to: string }; note?: string; source: { generation: number; asOf: string | null } }

/**
 * Cultural relationships between titles already in a member's constellation. A separate additive channel: never merged
 * into inferred relationship scores, and only between nodes the member can already see. `repOf` maps a visible copy to the
 * node that represents it.
 */
export function culturalEdgesFor(db: DrizzleDB, ctx: CulturalContext, nodeIds: Set<string>, viewable: string[] | null, repOf: (id: string) => string): CulturalEdge[] {
  const vis = visibleItemIds(db, [...ctx.itemWork.keys()], viewable)
  const nodesOfWork = new Map<string, Set<string>>()
  for (const [item, work] of ctx.itemWork) {
    if (!vis.has(item)) continue
    const node = nodeIds.has(item) ? item : repOf(item)
    if (!nodeIds.has(node)) continue
    nodesOfWork.set(work, new Set([...(nodesOfWork.get(work) ?? []), node]))
  }
  const out = new Map<string, CulturalEdge>()
  for (const r of ctx.ix.view.records.relationships) {
    if (!EDGE_PREDICATES.has(r.predicate as string)) continue
    const a = resolveWork(ctx.ix, r.subjectId as string), b = resolveWork(ctx.ix, r.objectId as string)
    if (!a || !b || a.workId === b.workId) continue
    for (const from of nodesOfWork.get(a.workId) ?? []) for (const to of nodesOfWork.get(b.workId) ?? []) {
      if (from === to) continue
      const id = `cultural:${(r.predicate as string).toLowerCase()}:${from}:${to}`
      if (!out.has(id)) out.set(id, { id, from, to, relation: (r.predicate as string).toLowerCase(), provenance: 'cultural', workIds: { from: a.workId, to: b.workId }, ...(r.publicNote ? { note: r.publicNote as string } : {}), source: { generation: ctx.generation, asOf: ctx.asOf } })
    }
  }
  return [...out.values()].sort((x, y) => x.id.localeCompare(y.id))
}
