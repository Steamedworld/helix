import { randomUUID } from 'crypto'
import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import type { CulturalView, Rec } from './contract'

/**
 * Wave XI-B canonical identity mapping. A canonical cultural WORK (from a verified package) is a different thing from a
 * Helix media item, edition, release or playback source: the mapping layer records an administrator's decision that a
 * Helix catalogue entry is a copy of a work, and nothing else. It never changes catalogue rows, playback equivalence,
 * library grants or any member's permissions.
 *
 * Title, original title, alternate titles and year only PROPOSE candidates; nothing is ever confirmed automatically.
 * No external identifier namespace is approved, so identifiers never confirm a match either (Helix's own provider ids,
 * such as stored TMDb/TVDB ids, are deliberately not read here). An administrator confirms a mapping through the Wave IX
 * approval contract; an uncertain match stays unresolved.
 */

export type HelixFamily = 'film' | 'series'
export interface HelixItemRef { id: string; kind: string; title: string; originalTitle: string | null; year: number | null }

const FILM_FORMATS = new Set(['feature_film', 'short_film', 'documentary', 'animation'])
const SERIES_FORMATS = new Set(['television_series', 'limited_series'])
/** Which Helix family a work may map to; null for anything Helix does not catalogue as a film or a series. */
export function workFamily(w: Rec): HelixFamily | null {
  const t = w.workType as { family?: string; format?: string } | undefined
  if (t?.family !== 'FILM_TV' || !t.format) return null
  return FILM_FORMATS.has(t.format) ? 'film' : SERIES_FORMATS.has(t.format) ? 'series' : null
}
/** Movies map to films and shows to series. Seasons and episodes map at show level; music, photos and the rest never map. */
export function itemFamily(kind: string): HelixFamily | null { return kind === 'movie' ? 'film' : kind === 'show' ? 'series' : null }

const ARTICLES = /^(the|a|an|le|la|les|l|el|los|las|der|die|das|il|lo|gli)\s+/
const EDITION_TAG = /\s*[([](?:[^)\]]*\b(?:cut|edition|version|remaster(?:ed)?|restored|extended|uncut|theatrical|imax|4k|uhd)\b[^)\]]*)[)\]]\s*$/i
/** Comparison form of a title: Unicode-folded, case- and accent-insensitive, edition tags and leading articles removed. */
export function normTitle(s: string): string {
  let t = s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()
  for (let i = 0; i < 3; i++) t = t.replace(EDITION_TAG, '')
  t = t.replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')
  const a = t.replace(ARTICLES, '')
  return a || t
}

export type TitleSignal = 'title' | 'original_title' | 'alternate_title' | 'short_title'
export interface Candidate {
  workId: string
  title: string
  year: number | null
  family: HelixFamily
  signals: TitleSignal[]
  yearDelta: number | null
  /** Why a person must look closely; never empty for an ambiguous case. */
  concerns: Array<'several_candidates' | 'ambiguous_identifier' | 'year_unknown' | 'year_differs' | 'short_title_only' | 'redirected'>
  redirectedFrom?: string
}
export interface Proposal {
  itemId: string
  /** Never 'confirmed': only an administrator confirms. */
  status: 'unmappable' | 'no_candidate' | 'candidate' | 'needs_review'
  reason: string
  candidates: Candidate[]
}

export interface WorkIndex { view: CulturalView; works: Map<string, Rec>; byTitle: Map<string, Array<{ workId: string; signal: TitleSignal }>>; ambiguous: Set<string> }
export function indexView(view: CulturalView): WorkIndex {
  const works = new Map<string, Rec>(view.records.works.map((w) => [w.id as string, w]))
  const byTitle = new Map<string, Array<{ workId: string; signal: TitleSignal }>>()
  const add = (text: unknown, workId: string, signal: TitleSignal) => {
    if (typeof text !== 'string' || !works.has(workId)) return
    const k = normTitle(text); if (!k) return
    const l = byTitle.get(k) ?? []
    if (!l.some((x) => x.workId === workId && x.signal === signal)) l.push({ workId, signal })
    byTitle.set(k, l)
  }
  for (const w of works.values()) { add(w.title, w.id as string, 'title'); add(w.originalTitle, w.id as string, 'original_title') }
  for (const a of view.records['alternate-titles']) add(a.text, a.workId as string, a.aliasType === 'SHORT_TITLE' ? 'short_title' : 'alternate_title')
  const ambiguous = new Set<string>()
  for (const i of view.records.identifiers) if (i.relation === 'AMBIGUOUS') ambiguous.add(i.workId as string)
  return { view, works, byTitle, ambiguous }
}

/** Follows the view's redirects (merged or superseded works). null when the chain ends at something withheld or revoked. */
export function resolveWork(ix: WorkIndex, workId: string): { workId: string; redirectedFrom?: string } | null {
  if (ix.works.has(workId)) return { workId }
  if (workId in ix.view.redirects) { const to = ix.view.redirects[workId]; return to && ix.works.has(to) ? { workId: to, redirectedFrom: workId } : null }
  return null
}

/** Candidate works for one Helix item. Deterministic and side-effect free; the outcome is a proposal, never a confirmation. */
export function propose(ix: WorkIndex, item: HelixItemRef): Proposal {
  const fam = itemFamily(item.kind)
  if (!fam) return { itemId: item.id, status: 'unmappable', reason: item.kind === 'episode' || item.kind === 'season' ? 'Episodes and seasons map through their show' : 'Only films and series map to cultural works', candidates: [] }
  const hits = new Map<string, Set<TitleSignal>>()
  for (const t of [item.title, item.originalTitle]) {
    if (!t) continue
    for (const h of ix.byTitle.get(normTitle(t)) ?? []) hits.set(h.workId, new Set([...(hits.get(h.workId) ?? []), h.signal]))
  }
  const out: Candidate[] = []
  for (const [workId, sig] of hits) {
    const w = ix.works.get(workId)!
    if (workFamily(w) !== fam) continue
    const wy = typeof w.year === 'number' ? w.year : null
    const yearDelta = item.year !== null && wy !== null ? Math.abs(item.year - wy) : null
    if (yearDelta !== null && yearDelta > 1) continue
    const signals = [...sig].sort()
    const concerns: Candidate['concerns'] = []
    if (ix.ambiguous.has(workId)) concerns.push('ambiguous_identifier')
    if (yearDelta === null) concerns.push('year_unknown')
    else if (yearDelta > 0) concerns.push('year_differs')
    if (signals.length === 1 && signals[0] === 'short_title') concerns.push('short_title_only')
    out.push({ workId, title: w.title as string, year: wy, family: fam, signals, yearDelta, concerns })
  }
  out.sort((a, b) => (a.yearDelta ?? 9) - (b.yearDelta ?? 9) || a.workId.localeCompare(b.workId))
  if (out.length > 1) for (const c of out) c.concerns.unshift('several_candidates')
  if (out.length === 0) return { itemId: item.id, status: 'no_candidate', reason: 'No work in the active package has a matching title, kind and year', candidates: [] }
  const review = out.some((c) => c.concerns.length > 0)
  return { itemId: item.id, status: review ? 'needs_review' : 'candidate', reason: review ? 'Uncertain: an administrator must compare the details before anything is linked' : 'One plausible work. It is still only a proposal until an administrator confirms it', candidates: out }
}

// ---- stored decisions ---------------------------------------------------------------------------------------------------

export interface MappingRow { id: string; workId: string; mediaItemId: string; decision: 'confirmed' | 'rejected'; decidedBy: string | null; decidedAt: string; evidence: Rec; note: string | null }
interface RawMapping { id: string; work_id: string; media_item_id: string; decision: 'confirmed' | 'rejected'; decided_by: string | null; decided_at: string; evidence_json: string; note: string | null }
const toRow = (r: RawMapping): MappingRow => ({ id: r.id, workId: r.work_id, mediaItemId: r.media_item_id, decision: r.decision, decidedBy: r.decided_by, decidedAt: r.decided_at, evidence: JSON.parse(r.evidence_json) as Rec, note: r.note })

export const listMappings = (db: DrizzleDB, q: { decision?: 'confirmed' | 'rejected'; workId?: string; mediaItemId?: string } = {}): MappingRow[] =>
  db.all<RawMapping>(sql`SELECT * FROM cultural_mappings WHERE 1 = 1
    ${q.decision ? sql`AND decision = ${q.decision}` : sql``} ${q.workId ? sql`AND work_id = ${q.workId}` : sql``} ${q.mediaItemId ? sql`AND media_item_id = ${q.mediaItemId}` : sql``}
    ORDER BY decided_at, id`).map(toRow)

export function decide(db: DrizzleDB, m: { workId: string; mediaItemId: string; decision: 'confirmed' | 'rejected'; by: string | null; at: string; evidence: Rec; note?: string | null }): void {
  db.run(sql`INSERT INTO cultural_mappings (id, work_id, media_item_id, decision, decided_by, decided_at, evidence_json, note)
    VALUES (${randomUUID()}, ${m.workId}, ${m.mediaItemId}, ${m.decision}, ${m.by}, ${m.at}, ${JSON.stringify(m.evidence)}, ${m.note ?? null})
    ON CONFLICT (work_id, media_item_id) DO UPDATE SET decision = excluded.decision, decided_by = excluded.decided_by, decided_at = excluded.decided_at, evidence_json = excluded.evidence_json, note = excluded.note`)
}
export function removeDecision(db: DrizzleDB, workId: string, mediaItemId: string): number {
  const before = listMappings(db, { workId, mediaItemId }).length
  db.run(sql`DELETE FROM cultural_mappings WHERE work_id = ${workId} AND media_item_id = ${mediaItemId}`)
  return before
}

/** The Helix item behind a mapping, read without any member scope (administrator use only). */
export function itemRef(db: DrizzleDB, id: string): HelixItemRef | null {
  const r = db.get<{ id: string; kind: string; title: string; original_title: string | null; year: number | null }>(sql`SELECT id, kind, title, original_title, year FROM media_items WHERE id = ${id}`)
  return r ? { id: r.id, kind: r.kind, title: r.title, originalTitle: r.original_title, year: r.year } : null
}

export type MappingState = 'active' | 'redirected' | 'withheld' | 'item_missing' | 'conflict'
/**
 * Effective state of each confirmed decision against the CURRENT view. A mapping to a revoked or withheld work is kept
 * (it is an obligation record) but produces nothing; a merged work follows its redirect; an item mapped to two different
 * live works is a conflict and produces nothing until an administrator resolves it.
 */
export function effectiveMappings(db: DrizzleDB, ix: WorkIndex | null): Array<MappingRow & { state: MappingState; effectiveWorkId: string | null }> {
  const rows = listMappings(db, { decision: 'confirmed' })
  const resolved = rows.map((r) => {
    const item = itemRef(db, r.mediaItemId)
    if (!item) return { ...r, state: 'item_missing' as MappingState, effectiveWorkId: null }
    const w = ix ? resolveWork(ix, r.workId) : null
    if (!w) return { ...r, state: 'withheld' as MappingState, effectiveWorkId: null }
    return { ...r, state: (w.redirectedFrom ? 'redirected' : 'active') as MappingState, effectiveWorkId: w.workId }
  })
  const perItem = new Map<string, Set<string>>()
  for (const r of resolved) if (r.effectiveWorkId) perItem.set(r.mediaItemId, new Set([...(perItem.get(r.mediaItemId) ?? []), r.effectiveWorkId]))
  return resolved.map((r) => (r.effectiveWorkId && (perItem.get(r.mediaItemId)?.size ?? 0) > 1 ? { ...r, state: 'conflict' as MappingState, effectiveWorkId: null } : r))
}

/** item id → live work id, for usable mappings only. */
export function itemWorkMap(db: DrizzleDB, ix: WorkIndex | null): Map<string, string> {
  const m = new Map<string, string>()
  for (const r of effectiveMappings(db, ix)) if (r.effectiveWorkId && (r.state === 'active' || r.state === 'redirected')) m.set(r.mediaItemId, r.effectiveWorkId)
  return m
}
