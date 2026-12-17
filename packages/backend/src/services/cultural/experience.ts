import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import type { Rec } from './contract'
import { listMappings, normTitle, propose, resolveWork, workFamily, type HelixItemRef } from './mapping'
import { visibleItemIds, type CulturalContext } from './member'

/**
 * Wave XI-C..F member experiences over the active cultural view: Pathways, Cultural Context, the published-relationship
 * layer, published Curator reasons and cross-media exploration.
 *
 * Rules every function here keeps:
 *  - Public package knowledge and private availability stay apart. Availability is decided only from the requesting
 *    member's current Scope, per request, with no cache shared between members.
 *  - Three availability states only: `available` (a confirmed link to a copy the member can see), `unknown` (a copy the
 *    member can see has an unresolved proposal for the work) and `not_in_libraries` (everything else, including copies
 *    that exist only in libraries the member cannot see). Nothing counts or hints at hidden copies.
 *  - Nothing is generated, paraphrased or scored: text is what the signed package says, after the revocation ledger and
 *    the rights policy. Nothing is fetched and nothing leaves the Home. URLs are passed through as descriptive data for
 *    the member's own browser; Helix never requests them.
 */

export type Availability = 'available' | 'unknown' | 'not_in_libraries'
export const AVAILABILITY_TEXT: Record<Availability, string> = {
  available: 'You can watch this',
  unknown: 'Can’t tell right now',
  not_in_libraries: 'Not in your libraries',
}

interface VisibleItem extends HelixItemRef { libraryId: string }
/**
 * One member's request-scoped view of their own films and series. Built once per request; never stored or shared.
 * `viewable` null = an administrator (every library), exactly as elsewhere in Helix.
 */
export interface MemberScope { viewable: string[] | null; items: Map<string, VisibleItem>; byTitle: Map<string, string[]>; linked: Map<string, string[]>; rejected: Set<string> }

const MAX_SCOPE_ITEMS = 20_000
export function memberScope(db: DrizzleDB, ctx: CulturalContext, viewable: string[] | null): MemberScope {
  const items = new Map<string, VisibleItem>()
  if (viewable === null || viewable.length > 0) {
    const rows = db.all<{ id: string; library_id: string; kind: string; title: string; original_title: string | null; year: number | null }>(sql`
      SELECT id, library_id, kind, title, original_title, year FROM media_items WHERE kind IN ('movie', 'show')
      ${viewable === null ? sql`` : sql`AND library_id IN (${sql.join(viewable.map((l) => sql`${l}`), sql`, `)})`}
      ORDER BY id LIMIT ${MAX_SCOPE_ITEMS}`)
    for (const r of rows) items.set(r.id, { id: r.id, libraryId: r.library_id, kind: r.kind, title: r.title, originalTitle: r.original_title, year: r.year })
  }
  const byTitle = new Map<string, string[]>()
  for (const it of items.values()) for (const t of new Set([it.title, it.originalTitle].filter((x): x is string => !!x).map(normTitle))) byTitle.set(t, [...(byTitle.get(t) ?? []), it.id])
  // Confirmed links from items this member can see. A link from a hidden copy is never read here.
  const vis = visibleItemIds(db, [...ctx.itemWork.keys()], viewable)
  const linked = new Map<string, string[]>()
  for (const [item, work] of ctx.itemWork) if (vis.has(item)) linked.set(work, [...(linked.get(work) ?? []), item].sort())
  const rejected = new Set(listMappings(db, { decision: 'rejected' }).map((r) => `${r.workId}|${r.mediaItemId}`))
  return { viewable, items, byTitle, linked, rejected }
}

/** Title keys the package publishes for a work: its title, original title and alternate titles. */
function workTitleKeys(ctx: CulturalContext, workId: string): string[] {
  const w = ctx.ix.works.get(workId)
  if (!w) return []
  const keys = new Set<string>()
  for (const t of [w.title, w.originalTitle]) if (typeof t === 'string') keys.add(normTitle(t))
  for (const a of ctx.ix.view.records['alternate-titles']) if (a.workId === workId && typeof a.text === 'string') keys.add(normTitle(a.text as string))
  return [...keys].filter(Boolean)
}

export interface WorkAvailability { state: Availability; items: string[]; reason?: string }
/** Availability of one (already resolved) work for this member. */
export function availabilityOf(ctx: CulturalContext, ms: MemberScope, workId: string): WorkAvailability {
  const items = ms.linked.get(workId) ?? []
  if (items.length) return { state: 'available', items }
  if (!workFamily(ctx.ix.works.get(workId) ?? {})) return { state: 'not_in_libraries', items: [] }
  // An in-scope copy that has not been linked yet, but plausibly is this work, makes the answer unknown, not "no".
  const seen = new Set<string>()
  for (const k of workTitleKeys(ctx, workId)) for (const id of ms.byTitle.get(k) ?? []) {
    if (seen.has(id)) continue
    seen.add(id)
    if (ctx.itemWork.has(id) || ms.rejected.has(`${workId}|${id}`)) continue
    const p = propose(ctx.ix, ms.items.get(id)!)
    if (p.candidates.some((c) => c.workId === workId)) return { state: 'unknown', items: [], reason: 'A title in your libraries may be this work, but no one has confirmed the link yet.' }
  }
  return { state: 'not_in_libraries', items: [] }
}

const workBrief = (ctx: CulturalContext, workId: string) => {
  const w = ctx.ix.works.get(workId)!
  const t = w.workType as { family: string; format: string }
  return { id: workId, title: w.title as string, ...(typeof w.year === 'number' ? { year: w.year } : {}), family: t.family, format: t.format }
}
const entityBrief = (e: Rec) => ({ id: e.id as string, kind: e.entityKind as string, name: e.name as string, ...(typeof e.startYear === 'number' ? { startYear: e.startYear } : {}), ...(typeof e.endYear === 'number' ? { endYear: e.endYear } : {}) })
const entityOf = (ctx: CulturalContext, id: string) => ctx.ix.view.records.entities.find((e) => e.id === id) ?? null

// ---- XI-C Pathways ------------------------------------------------------------------------------------------------------

function stepsOf(ctx: CulturalContext, pathwayId: string): Rec[] {
  return ctx.ix.view.records['pathway-steps'].filter((s) => s.pathwayId === pathwayId)
    .sort((a, b) => (a.position as number) - (b.position as number) || (a.id as string).localeCompare(b.id as string))
}

export function listPathways(ctx: CulturalContext) {
  return ctx.ix.view.records.pathways.map((p) => {
    const steps = stepsOf(ctx, p.id as string)
    return { id: p.id as string, title: p.title as string, ...(p.summary ? { summary: p.summary as string } : {}), ...(p.difficulty ? { difficulty: p.difficulty as string } : {}), stops: steps.filter((s) => s.stepType === 'ENTITY' && s.targetId && (resolveWork(ctx.ix, s.targetId as string) || entityOf(ctx, s.targetId as string))).length }
  }).sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
}

export type PathwayStep =
  | { id: string; position: number; type: 'work'; work: ReturnType<typeof workBrief> & { redirectedFrom?: string }; availability: WorkAvailability; narration?: string }
  | { id: string; position: number; type: 'entity'; entity: ReturnType<typeof entityBrief>; narration?: string }
  | { id: string; position: number; type: 'section'; title: string; narration?: string }
  | { id: string; position: number; type: 'pause' | 'note'; narration: string }

/**
 * A pathway resolved for one member. A stop whose target was revoked or is awaiting acknowledgement is left out (it is not
 * in the active view); `withdrawnStops` says how many, which is public package knowledge. `next` is the first stop the
 * member can watch and has not finished, judged only from their own watch state.
 */
export function pathwayFor(db: DrizzleDB, ctx: CulturalContext, ms: MemberScope, pathwayId: string, userId: string) {
  const p = ctx.ix.view.records.pathways.find((x) => x.id === pathwayId)
  if (!p) return null
  const steps: PathwayStep[] = []
  let withdrawn = 0
  for (const s of stepsOf(ctx, pathwayId)) {
    const base = { id: s.id as string, position: s.position as number, ...(s.narration ? { narration: s.narration as string } : {}) }
    if (s.stepType === 'ENTITY') {
      const r = s.targetId ? resolveWork(ctx.ix, s.targetId as string) : null
      if (r) { steps.push({ ...base, type: 'work', work: { ...workBrief(ctx, r.workId), ...(r.redirectedFrom ? { redirectedFrom: r.redirectedFrom } : {}) }, availability: availabilityOf(ctx, ms, r.workId) }); continue }
      const e = s.targetId ? entityOf(ctx, s.targetId as string) : null
      if (e) { steps.push({ ...base, type: 'entity', entity: entityBrief(e) }); continue }
      withdrawn++
    } else if (s.stepType === 'SECTION') {
      if (s.sectionTitle) steps.push({ ...base, type: 'section', title: s.sectionTitle as string })
    } else if (s.narration) {
      steps.push({ ...base, type: s.stepType === 'PAUSE' ? 'pause' : 'note', narration: s.narration as string })
    }
  }
  const workSteps = steps.filter((s): s is Extract<PathwayStep, { type: 'work' }> => s.type === 'work')
  const playable = workSteps.filter((s) => s.availability.state === 'available')
  const done = new Set(playable.length ? db.all<{ id: string }>(sql`SELECT media_item_id AS id FROM watch_states WHERE user_id = ${userId} AND completed = 1 AND media_item_id IN (${sql.join(playable.flatMap((s) => s.availability.items).map((i) => sql`${i}`), sql`, `)})`).map((r) => r.id) : [])
  const nextStep = playable.find((s) => !s.availability.items.some((i) => done.has(i)))
  return {
    pathway: { id: pathwayId, title: p.title as string, ...(p.summary ? { summary: p.summary as string } : {}), ...(p.difficulty ? { difficulty: p.difficulty as string } : {}) },
    steps,
    summary: { stops: workSteps.length, inYourLibraries: playable.length, withdrawnStops: withdrawn },
    next: nextStep ? { stepId: nextStep.id, mediaItemId: nextStep.availability.items[0] } : null,
    // The member's own titles, in pathway order, for "Save as a programme" through the ordinary collection endpoints.
    programmeItems: [...new Set(playable.map((s) => s.availability.items[0]))],
  }
}

/** Pathways that include a work (directly, or through a redirect). */
export function pathwaysContaining(ctx: CulturalContext, workId: string) {
  const ids = new Set<string>()
  for (const s of ctx.ix.view.records['pathway-steps']) if (s.stepType === 'ENTITY' && s.targetId && resolveWork(ctx.ix, s.targetId as string)?.workId === workId) ids.add(s.pathwayId as string)
  return listPathways(ctx).filter((p) => ids.has(p.id)).map((p) => ({ id: p.id, title: p.title }))
}

// ---- XI-D Cultural Context ----------------------------------------------------------------------------------------------

const CONTEXT_PREDICATES = new Set(['CREATED_BY', 'SET_IN', 'SET_DURING', 'CREATED_DURING', 'BELONGS_TO_REGION', 'BELONGS_TO_ERA', 'EXPRESSES_CURRENT', 'CONTAINS_MOTIF', 'FEATURES_MOTIF', 'ASSOCIATED_WITH', 'PRODUCED_BY', 'PUBLISHED_BY', 'USES_FORM'])
const INTERPRETIVE = new Set(['INTERPRETIVE', 'CURATORIAL'])

/** Entities a work is published as connected to (creators, regions, eras, currents, motifs). */
export function entitiesOfWork(ctx: CulturalContext, workId: string) {
  const out: Array<ReturnType<typeof entityBrief> & { predicate: string }> = []
  for (const r of ctx.ix.view.records.relationships) {
    if (!CONTEXT_PREDICATES.has(r.predicate as string)) continue
    const w = resolveWork(ctx.ix, r.subjectId as string)
    if (w?.workId !== workId) continue
    const e = entityOf(ctx, r.objectId as string)
    if (e) out.push({ ...entityBrief(e), predicate: r.predicate as string })
  }
  return out.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name) || a.predicate.localeCompare(b.predicate))
}

function claimsOf(ctx: CulturalContext, subjectId: string) {
  const prov = new Map(ctx.ix.view.records.provenance.map((p) => [p.id as string, p]))
  return ctx.ix.view.records.claims.filter((c) => c.subjectId === subjectId && typeof c.text === 'string').map((c) => ({
    id: c.id as string, kind: c.kind as string, interpretive: INTERPRETIVE.has(c.kind as string), text: c.text as string, confidence: c.confidence as string,
    sources: (c.sources as Array<{ provenanceId: string; link: string }>).flatMap((s) => {
      const p = prov.get(s.provenanceId)
      return p ? [{ label: p.label as string, type: p.type as string, link: s.link, ...(p.citation ? { citation: p.citation as string } : {}), ...(p.url ? { url: p.url as string } : {}) }] : []
    }),
  })).sort((a, b) => Number(a.interpretive) - Number(b.interpretive) || a.id.localeCompare(b.id))
}

/** Alternate titles with the member's language first (then the package order). No translation is ever produced. */
export function titlesFor(ctx: CulturalContext, workId: string, lang: string | null) {
  const l = lang?.toLowerCase().split('-')[0] ?? null
  const rank = (x: Rec) => (l && typeof x.language === 'string' && (x.language as string).toLowerCase().split('-')[0] === l ? 0 : 1)
  return ctx.ix.view.records['alternate-titles'].filter((a) => a.workId === workId)
    .sort((a, b) => rank(a) - rank(b) || (a.text as string).localeCompare(b.text as string))
    .map((a) => ({ text: a.text as string, aliasType: a.aliasType as string, ...(a.language ? { language: a.language as string } : {}) }))
}

const CROSS_PREDICATES = new Set(['ADAPTED_FROM', 'ADAPTED_INTO', 'TRANSLATED_FROM', 'PERFORMANCE_OF', 'REFERENCES', 'RESPONDS_TO', 'INFLUENCED_BY', 'SPIRITUAL_SUCCESSOR_TO', 'COLLECTS', 'ASSOCIATED_WITH'])
/**
 * XI-F: works in OTHER families connected to this one (the novel a film adapts, its score). Only what the package
 * publishes; never offered to read, listen or play inside Helix.
 */
export function relatedElsewhere(ctx: CulturalContext, workId: string) {
  const self = ctx.ix.works.get(workId)
  const fam = (self?.workType as { family?: string } | undefined)?.family
  const out = new Map<string, ReturnType<typeof workBrief> & { predicate: string; direction: 'outgoing' | 'incoming'; creators: string[] }>()
  for (const r of ctx.ix.view.records.relationships) {
    if (!CROSS_PREDICATES.has(r.predicate as string)) continue
    const s = resolveWork(ctx.ix, r.subjectId as string), o = resolveWork(ctx.ix, r.objectId as string)
    if (!s || !o || s.workId === o.workId) continue
    const other = s.workId === workId ? o.workId : o.workId === workId ? s.workId : null
    if (!other) continue
    const ow = ctx.ix.works.get(other)!
    if ((ow.workType as { family: string }).family === fam) continue
    const creators = entitiesOfWork(ctx, other).filter((e) => e.predicate === 'CREATED_BY').map((e) => e.name)
    const key = `${r.predicate}|${other}`
    if (!out.has(key)) out.set(key, { ...workBrief(ctx, other), predicate: r.predicate as string, direction: s.workId === workId ? 'outgoing' : 'incoming', creators })
  }
  return [...out.values()].sort((a, b) => a.family.localeCompare(b.family) || a.title.localeCompare(b.title) || a.predicate.localeCompare(b.predicate))
}

/** The publisher's own page, if the package names one. The only "Open on …" destination; Helix adds no identifiers to it. */
export function outboundOf(ctx: CulturalContext): { url: string; label: string } | null {
  const a = ctx.attribution as { url?: string; producerName?: string }
  return typeof a.url === 'string' && a.url.startsWith('https://') ? { url: a.url, label: `Open on ${a.producerName ?? 'the publisher'}` } : null
}

/** Everything the "Cultural context" tab shows for one of the member's titles. null when the title has no live link. */
export function contextForItem(ctx: CulturalContext, ms: MemberScope, itemId: string, lang: string | null) {
  const workId = ctx.itemWork.get(itemId)
  if (!workId || !ms.items.has(itemId) || !ctx.ix.works.get(workId)) return null
  const w = ctx.ix.works.get(workId)!
  return {
    work: { ...workBrief(ctx, workId), ...(w.originalTitle ? { originalTitle: w.originalTitle as string } : {}), ...(w.primaryLanguage ? { primaryLanguage: w.primaryLanguage as string } : {}), ...(w.countryOrRegionText ? { countryOrRegion: w.countryOrRegionText as string } : {}), ...(w.summary ? { summary: w.summary as string } : {}) },
    titles: titlesFor(ctx, workId, lang),
    entities: entitiesOfWork(ctx, workId),
    claims: claimsOf(ctx, workId),
    appearsIn: pathwaysContaining(ctx, workId),
    relatedElsewhere: relatedElsewhere(ctx, workId),
    // Helix has no automatic identity: every live link was made by an administrator.
    linkedBy: 'administrator' as const,
  }
}

/** An entity (era, region, current, motif, creator) and the works the package connects to it, each with this member's availability. */
export function entityFor(ctx: CulturalContext, ms: MemberScope, entityId: string) {
  const e = entityOf(ctx, entityId)
  if (!e) return null
  const works = new Map<string, { predicate: string }>()
  for (const r of ctx.ix.view.records.relationships) {
    if (r.objectId !== entityId) continue
    const w = resolveWork(ctx.ix, r.subjectId as string)
    if (w && !works.has(w.workId)) works.set(w.workId, { predicate: r.predicate as string })
  }
  return {
    entity: { ...entityBrief(e), ...(e.summary ? { summary: e.summary as string } : {}) },
    claims: claimsOf(ctx, entityId),
    works: [...works].map(([id, x]) => ({ ...workBrief(ctx, id), predicate: x.predicate, availability: availabilityOf(ctx, ms, id) }))
      .sort((a, b) => (a.year ?? 0) - (b.year ?? 0) || a.title.localeCompare(b.title)),
  }
}

// ---- XI-D published-relationship layer (constellation) ------------------------------------------------------------------

export interface CulturalNode { id: string; workId: string; label: string; year?: number; family: string; availability: 'not_in_libraries' | 'unknown' }
export interface LayerEdge { id: string; from: string; to: string; relation: string; provenance: 'cultural'; workIds: { from: string; to: string }; note?: string; source: { generation: number; asOf: string | null } }
const LAYER_PREDICATES = new Set(['REMAKE_OF', 'ADAPTED_FROM', 'ADAPTED_INTO', 'SPIRITUAL_SUCCESSOR_TO', 'TRANSLATED_FROM', 'INFLUENCED_BY', 'RESPONDS_TO', 'REFERENCES', 'CONTRASTS_WITH', 'ADJACENT_TO'])
/**
 * Works connected by a published relationship to a title in the member's constellation but not available to them. They are
 * public works: a node carries the package's title and the plain state, never a Helix card, poster, id or action. The node
 * is the same whether a hidden copy exists or not.
 */
export function culturalNodesFor(ctx: CulturalContext, ms: MemberScope, nodeWorks: Map<string, string[]>, cap = 24): { nodes: CulturalNode[]; edges: LayerEdge[] } {
  const nodes = new Map<string, CulturalNode>()
  const edges = new Map<string, LayerEdge>()
  for (const r of ctx.ix.view.records.relationships) {
    if (!LAYER_PREDICATES.has(r.predicate as string)) continue
    const a = resolveWork(ctx.ix, r.subjectId as string), b = resolveWork(ctx.ix, r.objectId as string)
    if (!a || !b || a.workId === b.workId) continue
    for (const [inside, outside, dir] of [[a.workId, b.workId, 'out'], [b.workId, a.workId, 'in']] as const) {
      const from = nodeWorks.get(inside)
      if (!from?.length || nodeWorks.has(outside)) continue
      const av = availabilityOf(ctx, ms, outside)
      if (av.state === 'available') continue // a title the member has is shown through their own card elsewhere, not here
      const nid = `work:${outside}`
      if (!nodes.has(nid)) {
        if (nodes.size >= cap) continue
        const w = workBrief(ctx, outside)
        nodes.set(nid, { id: nid, workId: outside, label: w.title, ...(w.year !== undefined ? { year: w.year } : {}), family: w.family, availability: av.state })
      }
      for (const f of from) {
        const [x, y] = dir === 'out' ? [f, nid] : [nid, f]
        const id = `cultural:${(r.predicate as string).toLowerCase()}:${x}:${y}`
        if (!edges.has(id)) edges.set(id, { id, from: x, to: y, relation: (r.predicate as string).toLowerCase(), provenance: 'cultural', workIds: { from: dir === 'out' ? inside : outside, to: dir === 'out' ? outside : inside }, ...(r.publicNote ? { note: r.publicNote as string } : {}), source: { generation: ctx.generation, asOf: ctx.asOf } })
      }
    }
  }
  return { nodes: [...nodes.values()].sort((x, y) => x.id.localeCompare(y.id)), edges: [...edges.values()].sort((x, y) => x.id.localeCompare(y.id)) }
}

// ---- XI-E published Curator reasons -------------------------------------------------------------------------------------

const REASON_KINDS = new Set(['CURRENT', 'MOTIF', 'ERA', 'REGION'])
export interface PublishedReason { entityId: string; kind: string; name: string; text: string; becauseYouWatched: boolean }
/**
 * Extra, labelled reasons for picks the Curator already made. They never change which titles are picked or their order.
 * `seenWorks` holds works behind titles the member finished; it is empty without the member's history consent.
 */
export function publishedReasons(ctx: CulturalContext, itemIds: string[], seenWorks: Set<string>): Map<string, PublishedReason[]> {
  const seenEntities = new Set<string>()
  for (const w of seenWorks) for (const e of entitiesOfWork(ctx, w)) if (REASON_KINDS.has(e.kind)) seenEntities.add(e.id)
  const out = new Map<string, PublishedReason[]>()
  for (const id of itemIds) {
    const w = ctx.itemWork.get(id)
    if (!w) continue
    const list = entitiesOfWork(ctx, w).filter((e) => REASON_KINDS.has(e.kind)).map((e) => {
      const shared = seenEntities.has(e.id)
      const where = e.kind === 'CURRENT' ? `the ${e.name} current` : e.kind === 'MOTIF' ? `the motif “${e.name}”` : e.name
      return { entityId: e.id, kind: e.kind, name: e.name, becauseYouWatched: shared, text: shared ? `Because you like works the publisher places in ${where}.` : `The publisher places this in ${where}.` }
    })
    const uniq = [...new Map(list.map((r) => [r.entityId, r])).values()].sort((a, b) => Number(b.becauseYouWatched) - Number(a.becauseYouWatched) || a.name.localeCompare(b.name))
    if (uniq.length) out.set(id, uniq.slice(0, 3))
  }
  return out
}

/** Whether a member lets published context shape their suggestions (default yes while the Bridge is on). */
export function usesCultureInSuggestions(db: DrizzleDB, userId: string): boolean {
  return db.get<{ v: number }>(sql`SELECT use_in_suggestions AS v FROM cultural_member_settings WHERE user_id = ${userId}`)?.v !== 0
}
export function setUsesCultureInSuggestions(db: DrizzleDB, userId: string, on: boolean, at: string): void {
  db.run(sql`INSERT INTO cultural_member_settings (user_id, use_in_suggestions, updated_at) VALUES (${userId}, ${on ? 1 : 0}, ${at})
    ON CONFLICT (user_id) DO UPDATE SET use_in_suggestions = excluded.use_in_suggestions, updated_at = excluded.updated_at`)
}
