import { createHash } from 'crypto'
import { sql, type SQL } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { ensureAssertions, staleItemsInScope, readAssertions, verifyEvidence, FRESH_ASSERTION, type Evidence } from './classifier'
import { rejectedRelations } from './reviewState'
import { loadDocs, type KnowledgeDoc } from './knowledgeDoc'
import { inList, intelKindsSql, scopeSql, type Scope } from './scope'
import { THEMES_V1, TAXONOMY_VERSION, type ThemeDef } from './taxonomy'
import { getIntelRuntime } from './runtime'
import { similarTitles } from './similar'
import { yieldLoop } from './guard'

/**
 * Media Constellations: a bounded, explainable relationship graph around a title, a theme or a creator.
 *
 * Permission model: nothing is precomputed globally. Candidate selection, ranking, top-k, counts and labels are all
 * computed from rows already restricted to the viewer's Scope in SQL (WHERE comes before ORDER/LIMIT), so a hidden
 * title can never displace, count towards, or label anything a viewer sees. Theme labels come from the static taxonomy,
 * never from titles. Ties break by id, so output is deterministic and the delete-hidden oracle holds exactly.
 */

export type Relation = 'theme' | 'creator' | 'shared_theme' | 'shared_creator' | 'collaboration' | 'similar' | 'contrast' | 'co_theme'
export type Provenance = 'verified' | 'inferred' | 'similarity' | 'admin'
export type FocusRef = { type: 'title'; id: string } | { type: 'theme'; id: string } | { type: 'creator'; name: string }

export interface GraphNode {
  id: string
  type: 'title' | 'theme' | 'creator'
  label: string
  /** Title nodes only. */
  year?: number | null
  kind?: string
  /** Theme/creator nodes: titles in the viewer's scope (scope-local). */
  count?: number
  definition?: string
}
export interface EdgeEvidence {
  /** For title–title edges: whose metadata the snippet came from. */
  itemId?: string
  field: string
  snippet: string
}
export interface GraphEdge {
  id: string
  from: string
  to: string
  relation: Relation
  provenance: Provenance
  /** 0..1 evidence strength. */
  strength: number
  band: 'strong' | 'moderate' | 'weak'
  explanation: string
  evidence: EdgeEvidence[]
}
export interface Constellation {
  focus: GraphNode
  nodes: GraphNode[]
  edges: GraphEdge[]
  coverage: { titlesInScope: number; classified: number; withThemes: number }
  notices: Array<'sparse_metadata' | 'index_warming' | 'no_connections'>
  /** What this release cannot derive from metadata; stated rather than guessed. */
  unavailable: string[]
  truncated: boolean
  taxonomyVersion: number
}

export const LIMITS = { nodes: 40, edges: 60, perRelation: 8, themes: 6, creators: 4, warmBudget: 400, titlesPerTheme: 24 } as const
const CREW = sql`('director', 'creator', 'writer')`
export const UNAVAILABLE = ['narrative_structure', 'cinematic_tradition', 'cultural_historical_context', 'atmosphere_tone']

const themeById = new Map<string, ThemeDef>(THEMES_V1.map((t) => [t.id, t]))
const band = (s: number): GraphEdge['band'] => (s >= 0.8 ? 'strong' : s >= 0.5 ? 'moderate' : 'weak')
const round2 = (n: number) => Math.round(n * 100) / 100

/** Effective theme assertions: FRESH classifier rows (see FRESH_ASSERTION) minus administrator rejections, plus administrator acceptances. */
export const EFF: SQL = sql`(
  SELECT item, theme, max(s) AS s FROM (
    SELECT a.media_item_id AS item, a.theme_id AS theme, a.strength AS s FROM intel_theme_assertions a
    WHERE ${FRESH_ASSERTION}
      AND NOT EXISTS (SELECT 1 FROM intel_theme_reviews r WHERE r.media_item_id = a.media_item_id AND r.theme_id = a.theme_id AND r.decision = 'rejected')
    UNION ALL
    SELECT r.media_item_id, r.theme_id, 1.0 FROM intel_theme_reviews r WHERE r.decision = 'accepted'
  ) GROUP BY item, theme
)`

function titleNode(d: KnowledgeDoc): GraphNode {
  return { id: d.id, type: 'title', label: d.title, year: d.year, kind: d.kind }
}
const themeNode = (id: string, count?: number): GraphNode => {
  const t = themeById.get(id)!
  return { id: `theme:${id}`, type: 'theme', label: t.label, definition: t.definition, ...(count !== undefined ? { count } : {}) }
}
const creatorNode = (name: string, count?: number): GraphNode => ({ id: `creator:${name.toLowerCase()}`, type: 'creator', label: name, ...(count !== undefined ? { count } : {}) })

const FIELD_LABEL: Record<string, string> = { title: 'title', originalTitle: 'original title', overview: 'description', genres: 'genres' }

function themeEvidence(itemId: string | undefined, ev: Evidence[], docs: Map<string, KnowledgeDoc>, ownerId: string): EdgeEvidence[] {
  const d = docs.get(ownerId)
  if (!d) return []
  return ev.filter((e) => verifyEvidence(d, e)).map((e) => ({ ...(itemId ? { itemId } : {}), field: e.field, snippet: e.snippet }))
}

// ---- scope helpers ------------------------------------------------------------------------------------------

export function titleVisible(db: DrizzleDB, scope: Scope, id: string): boolean {
  return !!db.get<{ id: string }>(sql`SELECT mi.id FROM media_items mi WHERE mi.id = ${id} AND ${scopeSql(scope)} AND ${intelKindsSql}`)
}

/**
 * Derive assertions for stale items inside the scope, within a fixed budget so one request never does unbounded work.
 * Works in small chunks and yields to the event loop between them, so playback and other requests are not starved.
 */
export async function warmScope(db: DrizzleDB, scope: Scope, budget: number = LIMITS.warmBudget): Promise<{ remaining: number }> {
  const stale = staleItemsInScope(db, scope, budget)
  for (let i = 0; i < stale.ids.length; i += 40) {
    ensureAssertions(db, stale.ids.slice(i, i + 40))
    await yieldLoop()
  }
  return { remaining: Math.max(0, stale.total - stale.ids.length) }
}

function coverageOf(db: DrizzleDB, scope: Scope): Constellation['coverage'] {
  const r = db.get<{ n: number; c: number; w: number }>(sql`
    SELECT count(*) AS n,
           sum(CASE WHEN c.media_item_id IS NOT NULL THEN 1 ELSE 0 END) AS c,
           sum(CASE WHEN EXISTS (SELECT 1 FROM ${EFF} e WHERE e.item = mi.id) THEN 1 ELSE 0 END) AS w
    FROM media_items mi LEFT JOIN intel_classified c ON c.media_item_id = mi.id AND c.taxonomy_version = ${TAXONOMY_VERSION}
    WHERE ${scopeSql(scope)} AND ${intelKindsSql}`)
  return { titlesInScope: r?.n ?? 0, classified: r?.c ?? 0, withThemes: r?.w ?? 0 }
}

/** Scope-local themes with how many in-scope titles carry them (call warmScope first). Themes with no in-scope title are not listed. */
export function listThemes(db: DrizzleDB, scope: Scope): Array<{ id: string; label: string; definition: string; count: number }> {
  const rows = db.all<{ theme: string; n: number }>(sql`
    SELECT e.theme AS theme, count(*) AS n FROM ${EFF} e JOIN media_items mi ON mi.id = e.item
    WHERE ${scopeSql(scope)} AND ${intelKindsSql} GROUP BY e.theme ORDER BY n DESC, e.theme ASC`)
  return rows.filter((r) => themeById.has(r.theme)).map((r) => ({ id: r.theme, label: themeById.get(r.theme)!.label, definition: themeById.get(r.theme)!.definition, count: r.n }))
}

// ---- construction -------------------------------------------------------------------------------------------

interface Cand { id: string; score: number }

function sharedThemeCandidates(db: DrizzleDB, scope: Scope, focus: string, cap: number): Array<Cand & { themes: string[] }> {
  const rows = db.all<{ id: string; score: number; themes: string }>(sql`
    SELECT e2.item AS id, sum(min(e1.s, e2.s)) AS score, group_concat(e1.theme, ',') AS themes
    FROM ${EFF} e1 JOIN ${EFF} e2 ON e1.theme = e2.theme AND e2.item <> e1.item
    JOIN media_items mi ON mi.id = e2.item
    WHERE e1.item = ${focus} AND ${scopeSql(scope)} AND ${intelKindsSql}
      AND NOT (
        EXISTS (SELECT 1 FROM intel_edge_reviews v WHERE v.decision = 'rejected' AND v.relation = 'shared_theme'
          AND ((v.a_id = ${focus} AND v.b_id = e2.item) OR (v.a_id = e2.item AND v.b_id = ${focus})))
        AND EXISTS (SELECT 1 FROM intel_edge_reviews v WHERE v.decision = 'rejected' AND v.relation = 'contrast'
          AND ((v.a_id = ${focus} AND v.b_id = e2.item) OR (v.a_id = e2.item AND v.b_id = ${focus}))))
    GROUP BY e2.item ORDER BY score DESC, e2.item ASC LIMIT ${cap}`)
  return rows.map((r) => ({ id: r.id, score: r.score, themes: r.themes.split(',').sort() }))
}

function sharedPeople(db: DrizzleDB, scope: Scope, focus: string, roles: 'crew' | 'cast', cap: number): Array<{ id: string; names: string[] }> {
  const roleSql = roles === 'crew' ? sql`p1.role IN ${CREW} AND p2.role IN ${CREW}` : sql`p1.role = 'cast' AND p2.role = 'cast'`
  const top = db.all<{ id: string; c: number }>(sql`
    SELECT p2.media_item_id AS id, count(DISTINCT lower(p2.name)) AS c
    FROM media_people p1 JOIN media_people p2 ON lower(p1.name) = lower(p2.name) AND p2.media_item_id <> p1.media_item_id
    JOIN media_items mi ON mi.id = p2.media_item_id
    WHERE p1.media_item_id = ${focus} AND ${roleSql} AND ${scopeSql(scope)} AND ${intelKindsSql}
      AND NOT EXISTS (SELECT 1 FROM intel_edge_reviews v WHERE v.decision = 'rejected' AND v.relation = ${roles === 'crew' ? 'shared_creator' : 'collaboration'}
        AND ((v.a_id = ${focus} AND v.b_id = p2.media_item_id) OR (v.a_id = p2.media_item_id AND v.b_id = ${focus})))
    GROUP BY p2.media_item_id ${roles === 'cast' ? sql`HAVING c >= 2` : sql``}
    ORDER BY c DESC, p2.media_item_id ASC LIMIT ${cap}`)
  if (top.length === 0) return []
  const names = db.all<{ id: string; name: string }>(sql`
    SELECT DISTINCT p2.media_item_id AS id, p1.name AS name
    FROM media_people p1 JOIN media_people p2 ON lower(p1.name) = lower(p2.name) AND p2.media_item_id <> p1.media_item_id
    WHERE p1.media_item_id = ${focus} AND ${roleSql} AND p2.media_item_id IN (${inList(top.map((t) => t.id))})
    ORDER BY p2.media_item_id, p1.name`)
  const by = new Map<string, string[]>()
  for (const n of names) by.set(n.id, [...(by.get(n.id) ?? []), n.name])
  return top.map((t) => ({ id: t.id, names: (by.get(t.id) ?? []).slice(0, 4) }))
}

function genresOf(db: DrizzleDB, ids: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  if (ids.length === 0) return out
  for (const r of db.all<{ id: string; genre: string }>(sql`SELECT media_item_id AS id, genre FROM media_genres WHERE media_item_id IN (${inList(ids)}) ORDER BY media_item_id, genre`)) {
    out.set(r.id, [...(out.get(r.id) ?? []), r.genre])
  }
  return out
}

function adminAccepted(db: DrizzleDB, scope: Scope, focus: string): Array<{ other: string; relation: string }> {
  return db.all<{ other: string; relation: string }>(sql`
    SELECT CASE WHEN v.a_id = ${focus} THEN v.b_id ELSE v.a_id END AS other, v.relation AS relation
    FROM intel_edge_reviews v
    JOIN media_items mi ON mi.id = CASE WHEN v.a_id = ${focus} THEN v.b_id ELSE v.a_id END
    WHERE v.decision = 'accepted' AND (v.a_id = ${focus} OR v.b_id = ${focus}) AND ${scopeSql(scope)} AND ${intelKindsSql}
    ORDER BY other, v.relation`)
}

function mkEdge(from: string, to: string, relation: Relation, provenance: Provenance, strength: number, explanation: string, evidence: EdgeEvidence[]): GraphEdge {
  const s = round2(Math.max(0, Math.min(1, strength)))
  return { id: `${relation}:${from}:${to}`, from, to, relation, provenance, strength: s, band: band(s), explanation, evidence }
}

const rank = (a: GraphEdge, b: GraphEdge): number => b.strength - a.strength || a.id.localeCompare(b.id)

function creatorCount(db: DrizzleDB, scope: Scope, name: string): number {
  return db.get<{ n: number }>(sql`SELECT count(DISTINCT p.media_item_id) AS n FROM media_people p JOIN media_items mi ON mi.id = p.media_item_id
    WHERE lower(p.name) = lower(${name}) AND ${scopeSql(scope)} AND ${intelKindsSql}`)?.n ?? 0
}

function emptyResult(focus: GraphNode, cov: Constellation['coverage'], warmRemaining: number, noConn: boolean, sparse: boolean): Constellation {
  const notices: Constellation['notices'] = []
  if (warmRemaining > 0) notices.push('index_warming')
  if (sparse) notices.push('sparse_metadata')
  if (noConn) notices.push('no_connections')
  return { focus, nodes: [focus], edges: [], coverage: cov, notices, unavailable: UNAVAILABLE, truncated: false, taxonomyVersion: TAXONOMY_VERSION }
}

export async function buildConstellation(db: DrizzleDB, scope: Scope, focus: FocusRef, opts: { relations?: Relation[]; signal?: AbortSignal } = {}): Promise<Constellation | null> {
  const want = (r: Relation) => !opts.relations || opts.relations.includes(r)
  if (focus.type === 'title' && !titleVisible(db, scope, focus.id)) return null
  if (focus.type === 'theme' && !themeById.has(focus.id)) return null
  const warm = await warmScope(db, scope)
  if (focus.type === 'title') ensureAssertions(db, [focus.id])
  const coverage = coverageOf(db, scope)

  const nodes = new Map<string, GraphNode>()
  let edges: GraphEdge[] = []
  const docs = new Map<string, KnowledgeDoc>()
  const loadInto = (ids: string[]) => { for (const d of loadDocs(db, ids.filter((i) => !docs.has(i)))) docs.set(d.id, d) }
  let truncated = false

  const addTitle = (id: string) => { const d = docs.get(id); if (d) nodes.set(id, titleNode(d)) }
  const themeCounts = new Map(listThemes(db, scope).map((t) => [t.id, t.count]))

  /** Title→theme edge from an effective assertion, with evidence re-verified against current metadata. */
  const themeEdge = (titleId: string, a: ReturnType<typeof readAssertions>[number]): GraphEdge | null => {
    const tn = themeNode(a.themeId, themeCounts.get(a.themeId) ?? 0)
    if (a.provenance === 'admin') {
      nodes.set(tn.id, tn)
      return mkEdge(titleId, tn.id, 'theme', 'admin', 1, `An administrator confirmed “${tn.label}” for this title.`, [])
    }
    const d = docs.get(titleId)
    const ev = d ? a.evidence.filter((e) => verifyEvidence(d, e)) : []
    if (ev.length === 0) return null // evidence no longer present in current metadata: the assertion is invalid
    nodes.set(tn.id, tn)
    return mkEdge(titleId, tn.id, 'theme', 'inferred', a.strength, `Wording in this title's ${FIELD_LABEL[ev[0].field] ?? ev[0].field} points to “${tn.label}” (inferred).`,
      ev.map((e) => ({ field: e.field, snippet: e.snippet })))
  }

  let focusNode: GraphNode

  if (focus.type === 'title') {
    loadInto([focus.id])
    focusNode = titleNode(docs.get(focus.id)!)
    nodes.set(focusNode.id, focusNode)
    const mine = readAssertions(db, [focus.id]).sort((x, y) => y.strength - x.strength || x.themeId.localeCompare(y.themeId))
    const sparse = docs.get(focus.id)!.completeness === 'sparse'

    if (want('theme')) for (const a of mine.slice(0, LIMITS.themes)) { const e = themeEdge(focus.id, a); if (e) edges.push(e) }

    if (want('creator')) {
      const crew = db.all<{ name: string }>(sql`SELECT DISTINCT p.name AS name FROM media_people p WHERE p.media_item_id = ${focus.id} AND p.role IN ${CREW} ORDER BY p.sort_order, p.name LIMIT ${LIMITS.creators}`)
      for (const c of crew) {
        const cn = creatorNode(c.name, creatorCount(db, scope, c.name))
        nodes.set(cn.id, cn)
        edges.push(mkEdge(focus.id, cn.id, 'creator', 'verified', 1, `${c.name} is credited on this title in the catalogue.`, [{ field: 'credits', snippet: c.name }]))
      }
    }

    const rel: GraphEdge[] = []
    const cands = want('shared_theme') || want('contrast') ? sharedThemeCandidates(db, scope, focus.id, LIMITS.perRelation * 3) : []
    const crewShared = want('shared_creator') ? sharedPeople(db, scope, focus.id, 'crew', LIMITS.perRelation) : []
    const castShared = want('collaboration') ? sharedPeople(db, scope, focus.id, 'cast', LIMITS.perRelation) : []
    let similar: Awaited<ReturnType<typeof similarTitles>> = []
    if (want('similar') && getIntelRuntime(db).semanticAvailable) {
      try { similar = ((await similarTitles(db, scope, focus.id, LIMITS.perRelation * 2)) ?? []).filter((h) => h.method === 'meaning') } catch { similar = [] }
    }
    const accepted = adminAccepted(db, scope, focus.id)
    if (opts.signal?.aborted) return null

    const ids = new Set<string>([...cands.map((c) => c.id), ...crewShared.map((c) => c.id), ...castShared.map((c) => c.id), ...similar.map((s) => s.mediaItemId), ...accepted.map((a) => a.other)])
    loadInto([...ids])
    // A review decision applies to exactly the relation it names: it is checked per edge, not per pair.
    const rejected = rejectedRelations(db, focus.id, [...ids])
    const assertionsOf = new Map<string, ReturnType<typeof readAssertions>>()
    for (const a of readAssertions(db, [focus.id, ...ids])) assertionsOf.set(a.mediaItemId, [...(assertionsOf.get(a.mediaItemId) ?? []), a])
    const genres = genresOf(db, [focus.id, ...ids])
    const fg = new Set(genres.get(focus.id) ?? [])

    for (const c of cands) {
      if (!docs.has(c.id)) continue
      for (const themeId of c.themes) {
        const mineA = (assertionsOf.get(focus.id) ?? []).find((a) => a.themeId === themeId)
        const theirA = (assertionsOf.get(c.id) ?? []).find((a) => a.themeId === themeId)
        if (!mineA || !theirA) continue
        const evA = mineA.provenance === 'admin' ? [] : mineA.evidence.filter((e) => verifyEvidence(docs.get(focus.id)!, e))
        const evB = theirA.provenance === 'admin' ? [] : theirA.evidence.filter((e) => verifyEvidence(docs.get(c.id)!, e))
        const okA = mineA.provenance === 'admin' || evA.length > 0
        const okB = theirA.provenance === 'admin' || evB.length > 0
        if (!okA || !okB) continue
        const label = themeById.get(themeId)!.label
        const evidence: EdgeEvidence[] = [
          ...evA.slice(0, 1).map((e) => ({ itemId: focus.id, field: e.field, snippet: e.snippet })),
          ...evB.slice(0, 1).map((e) => ({ itemId: c.id, field: e.field, snippet: e.snippet })),
        ]
        const strength = Math.min(mineA.strength, theirA.strength)
        const g = genres.get(c.id) ?? []
        const disjoint = fg.size > 0 && g.length > 0 && g.every((x) => !fg.has(x))
        const relation: Relation = disjoint && want('contrast') ? 'contrast' : 'shared_theme'
        if (rejected.has(`${c.id}:${relation}`)) continue
        if (disjoint && want('contrast')) {
          rel.push(mkEdge(focus.id, c.id, 'contrast', 'inferred', strength * 0.8,
            `Both explore “${label}”, but the catalogue files them under different genres (${[...fg].slice(0, 2).join(', ')} vs ${g.slice(0, 2).join(', ')}).`, evidence))
        } else if (want('shared_theme')) {
          rel.push(mkEdge(focus.id, c.id, 'shared_theme', mineA.provenance === 'admin' || theirA.provenance === 'admin' ? 'admin' : 'inferred', strength,
            `Both titles are tagged “${label}”, inferred from wording in each description.`, evidence))
        }
        addTitle(c.id)
      }
    }
    for (const c of crewShared) {
      if (!docs.has(c.id) || c.names.length === 0) continue
      rel.push(mkEdge(focus.id, c.id, 'shared_creator', 'verified', Math.min(1, 0.6 + 0.2 * c.names.length),
        `Both credit ${c.names.join(', ')} as director, writer or creator. Matched on the credited name.`, c.names.map((n) => ({ field: 'credits', snippet: n }))))
      addTitle(c.id)
    }
    for (const c of castShared) {
      if (!docs.has(c.id) || c.names.length < 2) continue
      rel.push(mkEdge(focus.id, c.id, 'collaboration', 'verified', Math.min(1, 0.3 + 0.15 * c.names.length),
        `Both list the same cast members: ${c.names.join(', ')}. Matched on the credited name.`, c.names.map((n) => ({ field: 'credits', snippet: n }))))
      addTitle(c.id)
    }
    for (const s of similar) {
      if (!docs.has(s.mediaItemId) || rejected.has(`${s.mediaItemId}:similar`)) continue
      rel.push(mkEdge(focus.id, s.mediaItemId, 'similar', 'similarity', s.score, 'The descriptions are close in meaning according to the local embedding model (similarity, not a verified fact).', []))
      addTitle(s.mediaItemId)
    }
    for (const a of accepted) {
      if (!docs.has(a.other) || !want(a.relation as Relation) || !['shared_theme', 'shared_creator', 'collaboration', 'similar', 'contrast'].includes(a.relation)) continue
      rel.push(mkEdge(focus.id, a.other, a.relation as Relation, 'admin', 1, 'An administrator confirmed this connection.', []))
      addTitle(a.other)
    }

    // Bound: keep the strongest few per relation (ties by id), then the strongest overall. A pair keeps its best edge per relation.
    const bestPerKey = new Map<string, GraphEdge>()
    for (const e of rel.sort(rank)) { const k = `${e.relation}:${e.to}`; if (!bestPerKey.has(k)) bestPerKey.set(k, e) }
    const byRelation = new Map<string, GraphEdge[]>()
    for (const e of [...bestPerKey.values()].sort(rank)) byRelation.set(e.relation, [...(byRelation.get(e.relation) ?? []), e])
    const kept: GraphEdge[] = []
    for (const [, list] of [...byRelation.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (list.length > LIMITS.perRelation) truncated = true
      kept.push(...list.slice(0, LIMITS.perRelation))
    }
    edges.push(...kept.sort(rank))

    return finish(sparse)
  }

  if (focus.type === 'theme') {
    const def = themeById.get(focus.id)!
    focusNode = themeNode(focus.id, themeCounts.get(focus.id) ?? 0)
    nodes.set(focusNode.id, focusNode)
    const rows = db.all<{ id: string; s: number }>(sql`
      SELECT e.item AS id, e.s AS s FROM ${EFF} e JOIN media_items mi ON mi.id = e.item
      WHERE e.theme = ${focus.id} AND ${scopeSql(scope)} AND ${intelKindsSql}
      ORDER BY e.s DESC, e.item ASC LIMIT ${LIMITS.titlesPerTheme}`)
    const total = themeCounts.get(focus.id) ?? 0
    if (total > rows.length) truncated = true
    loadInto(rows.map((r) => r.id))
    const as = new Map(readAssertions(db, rows.map((r) => r.id)).filter((a) => a.themeId === focus.id).map((a) => [a.mediaItemId, a]))
    for (const r of rows) {
      const a = as.get(r.id)
      if (!a || !docs.has(r.id)) continue
      const e = themeEdge(r.id, a)
      if (!e) continue
      addTitle(r.id)
      edges.push({ ...e, from: r.id, to: focusNode.id, id: `theme:${r.id}:${focusNode.id}`, explanation: e.provenance === 'admin' ? e.explanation : `Wording in this title's ${FIELD_LABEL[e.evidence[0]?.field] ?? 'metadata'} points to “${def.label}” (inferred).` })
    }
    if (want('co_theme')) {
      const co = db.all<{ theme: string; n: number }>(sql`
        SELECT e2.theme AS theme, count(DISTINCT e2.item) AS n FROM ${EFF} e1 JOIN ${EFF} e2 ON e2.item = e1.item AND e2.theme <> e1.theme
        JOIN media_items mi ON mi.id = e1.item
        WHERE e1.theme = ${focus.id} AND ${scopeSql(scope)} AND ${intelKindsSql}
        GROUP BY e2.theme ORDER BY n DESC, e2.theme ASC LIMIT ${LIMITS.themes}`)
      for (const c of co) {
        if (!themeById.has(c.theme)) continue
        const tn = themeNode(c.theme, themeCounts.get(c.theme) ?? 0)
        nodes.set(tn.id, tn)
        edges.push(mkEdge(focusNode.id, tn.id, 'co_theme', 'inferred', c.n / Math.max(1, total),
          `${c.n} title${c.n === 1 ? '' : 's'} you can see carry both “${def.label}” and “${tn.label}” (inferred).`, []))
      }
    }
    return finish(false)
  }

  // creator focus
  const name = focus.name.trim().slice(0, 120)
  const rows = db.all<{ id: string; name: string }>(sql`
    SELECT DISTINCT p.media_item_id AS id, p.name AS name FROM media_people p JOIN media_items mi ON mi.id = p.media_item_id
    WHERE lower(p.name) = lower(${name}) AND ${scopeSql(scope)} AND ${intelKindsSql}
    ORDER BY p.media_item_id LIMIT ${LIMITS.titlesPerTheme}`)
  const shownName = rows[0]?.name ?? name
  focusNode = creatorNode(shownName, creatorCount(db, scope, name))
  nodes.set(focusNode.id, focusNode)
  if (rows.length === 0) return emptyResult(focusNode, coverage, warm.remaining, true, false)
  if ((focusNode.count ?? 0) > rows.length) truncated = true
  loadInto(rows.map((r) => r.id))
  for (const r of rows) {
    if (!docs.has(r.id)) continue
    addTitle(r.id)
    edges.push(mkEdge(r.id, focusNode.id, 'creator', 'verified', 1, `${shownName} is credited on this title in the catalogue.`, [{ field: 'credits', snippet: shownName }]))
  }
  if (want('theme')) {
    const th = db.all<{ theme: string; n: number }>(sql`
      SELECT e.theme AS theme, count(*) AS n FROM ${EFF} e WHERE e.item IN (${inList(rows.map((r) => r.id))}) GROUP BY e.theme ORDER BY n DESC, e.theme ASC LIMIT ${LIMITS.themes}`)
    for (const t of th) {
      if (!themeById.has(t.theme)) continue
      const tn = themeNode(t.theme, themeCounts.get(t.theme) ?? 0)
      nodes.set(tn.id, tn)
      edges.push(mkEdge(focusNode.id, tn.id, 'theme', 'inferred', t.n / rows.length, `${t.n} of this creator's titles you can see carry “${tn.label}” (inferred).`, []))
    }
  }
  return finish(false)

  function finish(sparse: boolean): Constellation {
    // Drop edges whose endpoints are not nodes, then bound nodes/edges deterministically (strongest first).
    edges = edges.filter((e) => nodes.has(e.from) && nodes.has(e.to)).sort(rank)
    if (edges.length > LIMITS.edges) { edges = edges.slice(0, LIMITS.edges); truncated = true }
    const used = new Set<string>([focusNode.id])
    for (const e of edges) { used.add(e.from); used.add(e.to) }
    let list = [...nodes.values()].filter((n) => used.has(n.id)).sort((a, b) => (a.id === focusNode.id ? -1 : b.id === focusNode.id ? 1 : a.id.localeCompare(b.id)))
    if (list.length > LIMITS.nodes) { list = list.slice(0, LIMITS.nodes); truncated = true; const keep = new Set(list.map((n) => n.id)); edges = edges.filter((e) => keep.has(e.from) && keep.has(e.to)) }
    const notices: Constellation['notices'] = []
    if (warm.remaining > 0) notices.push('index_warming')
    if (sparse) notices.push('sparse_metadata')
    if (!edges.some((e) => e.relation !== 'theme' && e.relation !== 'creator') && focus.type === 'title') notices.push('no_connections')
    return { focus: focusNode, nodes: list, edges, coverage, notices, unavailable: UNAVAILABLE, truncated, taxonomyVersion: TAXONOMY_VERSION }
  }
}

// ---- cache --------------------------------------------------------------------------------------------------

const caches = new WeakMap<DrizzleDB, Map<string, { c: Constellation; ids: string[] }>>()
const CACHE_MAX = 64

/**
 * Validity key: member, the exact authorised libraries, the scope-local catalogue revision (count and latest update),
 * the classification revision for that scope, the administrator-review revision, taxonomy version, the request and
 * the embedding model identity (similarity edges depend on it). Not enough on its own: every hit is re-resolved
 * against the CURRENT scope before it is returned.
 */
/** Scope-local revisions of everything a derived result depends on besides the viewer and the request. */
export function scopeStamp(db: DrizzleDB, scope: Scope): unknown[] {
  const cat = db.get<{ n: number; u: string | null }>(sql`SELECT count(*) AS n, max(mi.updated_at) AS u FROM media_items mi WHERE ${scopeSql(scope)} AND ${intelKindsSql}`)
  const cls = db.get<{ n: number; u: string | null }>(sql`SELECT count(*) AS n, max(c.built_at) AS u FROM intel_classified c JOIN media_items mi ON mi.id = c.media_item_id WHERE ${scopeSql(scope)} AND ${intelKindsSql}`)
  const rv = db.get<{ n: number; u: string | null }>(sql`SELECT count(*) AS n, max(at) AS u FROM intel_theme_reviews`)
  const ev = db.get<{ n: number; u: string | null }>(sql`SELECT count(*) AS n, max(at) AS u FROM intel_edge_reviews`)
  return [cat, cls, rv, ev, TAXONOMY_VERSION]
}

export function revisionKey(db: DrizzleDB, scope: Scope, memberId: string, focus: FocusRef, relations: string[] | undefined): string {
  const rt = getIntelRuntime(db)
  const model = rt.semanticAvailable ? (rt.settings.embedding?.model ?? 'model') : 'none'
  return createHash('sha256').update(JSON.stringify([memberId, scope.ids, scopeStamp(db, scope), focus, [...(relations ?? [])].sort(), model])).digest('hex')
}

export async function constellationCached(db: DrizzleDB, scope: Scope, memberId: string, focus: FocusRef, relations?: Relation[], signal?: AbortSignal): Promise<{ result: Constellation | null; cached: boolean }> {
  // Warm first so the key reflects any freshly derived classification.
  await warmScope(db, scope)
  const key = revisionKey(db, scope, memberId, focus, relations)
  let m = caches.get(db)
  if (!m) { m = new Map(); caches.set(db, m) }
  const hit = m.get(key)
  if (hit) {
    const titleIds = hit.ids
    const still = titleIds.length === 0 ? 0 : (db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_items mi WHERE mi.id IN (${inList(titleIds)}) AND ${scopeSql(scope)} AND ${intelKindsSql}`)?.n ?? 0)
    if (still === titleIds.length) { m.delete(key); m.set(key, hit); return { result: hit.c, cached: true } }
    m.delete(key)
  }
  const result = await buildConstellation(db, scope, focus, { relations, signal })
  if (result) {
    m.set(key, { c: result, ids: result.nodes.filter((n) => n.type === 'title').map((n) => n.id) })
    while (m.size > CACHE_MAX) m.delete(m.keys().next().value as string)
  }
  return { result, cached: false }
}
