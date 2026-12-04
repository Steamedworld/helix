import { sql, type SQL } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { searchIndexAvailable, toFtsQuery } from './searchIndex'
import { intelCandidates, type SearchMode, type Why } from '../intel/search'
import { makeScope } from '../intel/scope'

/**
 * Library search and filtered browse.
 *
 * The lexical provider (FTS5, BM25-ranked) is built in. Additional providers — e.g.
 * a local embedding-based semantic search — register through registerSearchProvider
 * and are merged by reciprocal-rank fusion. Every provider receives the viewer's
 * permitted library set and must not return items outside it; results are filtered
 * again here regardless.
 */

export const BROWSE_KINDS = ['movie', 'show', 'episode', 'other'] as const
export type BrowseKind = typeof BROWSE_KINDS[number]
export const SORTS = ['relevance', 'title', 'year', 'added'] as const
export type SortKey = typeof SORTS[number]

export interface LibraryFilters {
  kinds?: BrowseKind[]
  genres?: string[]
  person?: string
  yearFrom?: number
  yearTo?: number
  libraryIds?: string[]
  /** Only items the viewer has not finished (movies/episodes). */
  unwatched?: boolean
}

export interface SearchRequest extends LibraryFilters {
  query?: string
  sort?: SortKey
  /** `lexical` (default) is the shipped search. `strong`, `hybrid` and `semantic` are the Helix Intelligence modes. */
  mode?: SearchMode
  /** Collect per-result match explanations (why each item matched). */
  explain?: boolean
  limit: number
  offset: number
  /** null = all libraries (admin). Empty array = none. */
  viewableLibraryIds: string[] | null
  userId: string
}

export interface SearchHit { mediaItemId: string; score: number }

export interface SearchProvider {
  id: string
  /** Return ranked candidate ids for a free-text query (best first). */
  search(db: DrizzleDB, query: string, scope: { viewableLibraryIds: string[] | null; limit: number }): Promise<SearchHit[]>
}

const providers: SearchProvider[] = []

/** Extension point for additional (e.g. semantic) search providers. */
export function registerSearchProvider(p: SearchProvider): void {
  if (!providers.some((x) => x.id === p.id)) providers.push(p)
}
export function unregisterSearchProvider(id: string): void {
  const i = providers.findIndex((p) => p.id === id)
  if (i >= 0) providers.splice(i, 1)
}
export function listSearchProviders(): string[] {
  return ['lexical', ...providers.map((p) => p.id)]
}

function inList(values: string[]): SQL {
  return sql.join(values.map((v) => sql`${v}`), sql`, `)
}

function scopeClause(ids: string[] | null): SQL {
  if (ids === null) return sql`1 = 1`
  if (ids.length === 0) return sql`1 = 0`
  return sql`mi.library_id IN (${inList(ids)})`
}

/** Lexical candidates: FTS5 with BM25 column weights, falling back to substring match. */
function lexicalSearch(db: DrizzleDB, query: string, ids: string[] | null, limit: number): SearchHit[] {
  const fts = toFtsQuery(query)
  if (!fts) return []
  if (searchIndexAvailable(db)) {
    try {
      const rows = db.all<{ id: string; rank: number }>(sql`
        SELECT s.media_item_id AS id, bm25(media_search, 10.0, 6.0, 1.0, 3.0, 4.0) AS rank
        FROM media_search s
        JOIN media_items mi ON mi.id = s.media_item_id
        WHERE media_search MATCH ${fts} AND ${scopeClause(ids)}
        ORDER BY rank
        LIMIT ${limit}
      `)
      if (rows.length > 0) return rows.map((r) => ({ mediaItemId: r.id, score: -r.rank }))
    } catch {
      // malformed query is impossible after toFtsQuery, but never fail a search
    }
  }
  const pattern = `%${query.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`
  const rows = db.all<{ id: string }>(sql`
    SELECT mi.id FROM media_items mi
    WHERE (mi.title LIKE ${pattern} ESCAPE '\\' OR mi.original_title LIKE ${pattern} ESCAPE '\\' OR mi.episode_title LIKE ${pattern} ESCAPE '\\')
      AND ${scopeClause(ids)}
    LIMIT ${limit}
  `)
  return rows.map((r, i) => ({ mediaItemId: r.id, score: 1 / (i + 1) }))
}

/** Reciprocal-rank fusion of several ranked lists (k = 60). */
export function fuseRankings(lists: SearchHit[][]): SearchHit[] {
  const scores = new Map<string, number>()
  for (const list of lists) {
    list.forEach((h, rank) => scores.set(h.mediaItemId, (scores.get(h.mediaItemId) ?? 0) + 1 / (60 + rank + 1)))
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([mediaItemId, score]) => ({ mediaItemId, score }))
}

function filterClauses(req: LibraryFilters & { userId: string }): SQL[] {
  const kinds = req.kinds?.length ? req.kinds : ['movie', 'show', 'other']
  return [sql`mi.kind IN (${inList(kinds)})`, ...nonKindClauses(req)]
}

/** Every filter except kind. Intelligence retrieval applies these before its candidate cap; kind is applied after episodes lift to shows. */
function nonKindClauses(req: LibraryFilters & { userId: string }): SQL[] {
  const c: SQL[] = []
  if (req.libraryIds?.length) c.push(sql`mi.library_id IN (${inList(req.libraryIds)})`)
  if (req.yearFrom !== undefined) c.push(sql`mi.year >= ${req.yearFrom}`)
  if (req.yearTo !== undefined) c.push(sql`mi.year <= ${req.yearTo}`)
  for (const g of req.genres ?? []) {
    c.push(sql`EXISTS (SELECT 1 FROM media_genres g WHERE g.media_item_id = mi.id AND g.genre = ${g} COLLATE NOCASE)`)
  }
  if (req.person) {
    c.push(sql`EXISTS (SELECT 1 FROM media_people p WHERE p.media_item_id = mi.id AND p.name = ${req.person} COLLATE NOCASE)`)
  }
  if (req.unwatched) {
    c.push(sql`NOT EXISTS (SELECT 1 FROM watch_states w WHERE w.media_item_id = mi.id AND w.user_id = ${req.userId} AND w.completed = 1)`)
  }
  return c
}

function orderClause(sort: SortKey): SQL {
  switch (sort) {
    case 'year': return sql`mi.year DESC NULLS LAST, coalesce(mi.sort_title, lower(mi.title)) ASC`
    case 'added': return sql`mi.created_at DESC`
    default: return sql`coalesce(mi.sort_title, lower(mi.title)) ASC`
  }
}

export interface SearchResult { ids: string[]; total: number; providers: string[]; why?: Record<string, Why>; degraded?: string | null }

/**
 * Search (when `query` is given) or browse (no query). Always permission-scoped.
 * Missing media files do not hide an item — availability is reported separately.
 */
export async function searchLibrary(db: DrizzleDB, req: SearchRequest): Promise<SearchResult> {
  const scope = scopeClause(req.viewableLibraryIds)
  const where = sql.join([scope, ...filterClauses(req)], sql` AND `)
  const q = req.query?.trim()

  if (!q) {
    const totalRow = db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_items mi WHERE ${where}`)
    const rows = db.all<{ id: string }>(sql`
      SELECT mi.id FROM media_items mi WHERE ${where}
      ORDER BY ${orderClause(req.sort === 'relevance' || !req.sort ? 'title' : req.sort)}
      LIMIT ${req.limit} OFFSET ${req.offset}
    `)
    return { ids: rows.map((r) => r.id), total: totalRow?.n ?? 0, providers: [] }
  }

  const candidateLimit = 500
  const mode: SearchMode = req.mode ?? 'lexical'
  let lists: SearchHit[][]
  let used: string[]
  let hitWhy: Map<string, Why> | undefined
  let degraded: string | null = null
  if (mode === 'lexical') {
    lists = [lexicalSearch(db, q, req.viewableLibraryIds, candidateLimit)]
    used = ['lexical']
    for (const p of providers) {
      try {
        lists.push(await p.search(db, q, { viewableLibraryIds: req.viewableLibraryIds, limit: candidateLimit }))
        used.push(p.id)
      } catch {
        // a failing optional provider never breaks search
      }
    }
  } else {
    // Helix Intelligence: scope and filters are applied while selecting candidates, before any cap.
    const r = await intelCandidates(db, q, mode, { scope: makeScope(req.viewableLibraryIds), filters: nonKindClauses(req), limit: candidateLimit })
    lists = [r.ranked]
    used = r.used
    hitWhy = r.why
    degraded = r.degraded
  }
  const ranked = lists.length === 1 ? lists[0] : fuseRankings(lists)
  if (ranked.length === 0) return { ids: [], total: 0, providers: used, degraded }

  // Episodes match their show: lift an episode hit to its show unless episodes were asked for.
  const wantEpisodes = req.kinds?.includes('episode')
  let candidateIds = ranked.map((h) => h.mediaItemId)
  const candidateToShow = new Map<string, string>()
  if (!wantEpisodes) {
    const lifts = db.all<{ id: string; show_id: string | null }>(sql`
      SELECT e.id, s.parent_id AS show_id FROM media_items e
      JOIN media_items s ON s.id = e.parent_id
      WHERE e.kind = 'episode' AND e.id IN (${inList(candidateIds)})
    `)
    const toShow = new Map(lifts.map((l) => [l.id, l.show_id]))
    for (const [id, show] of toShow) if (show) candidateToShow.set(id, show)
    const seen = new Set<string>()
    candidateIds = candidateIds
      .map((id) => toShow.get(id) ?? id)
      .filter((id) => (seen.has(id) ? false : (seen.add(id), true)))
  }

  // Apply filters + permissions to the ranked candidates, preserving rank order.
  const allowed = new Set(db.all<{ id: string }>(sql`
    SELECT mi.id FROM media_items mi WHERE mi.id IN (${inList(candidateIds)}) AND ${where}
  `).map((r) => r.id))
  let ordered = candidateIds.filter((id) => allowed.has(id))
  if (req.sort && req.sort !== 'relevance') {
    const sortedRows = db.all<{ id: string }>(sql`
      SELECT mi.id FROM media_items mi WHERE mi.id IN (${inList(ordered.length ? ordered : [''])})
      ORDER BY ${orderClause(req.sort)}
    `)
    ordered = sortedRows.map((r) => r.id)
  }
  const pageIds = ordered.slice(req.offset, req.offset + req.limit)
  let why: Record<string, Why> | undefined
  if (req.explain && hitWhy) {
    why = {}
    const lift = new Map<string, string>()
    for (const h of ranked) {
      // an episode hit explains its show; merge when several hits lift to one title
      const target = (candidateToShow.get(h.mediaItemId) ?? h.mediaItemId)
      const w = hitWhy.get(h.mediaItemId)
      if (!w || !pageIds.includes(target)) continue
      const cur = why[target]
      if (!cur) why[target] = { ...w, by: [...w.by] }
      else {
        for (const b of w.by) if (!cur.by.includes(b)) cur.by.push(b)
        if (w.terms) cur.terms = [...new Set([...(cur.terms ?? []), ...w.terms])].sort()
        if (w.fields) cur.fields = [...new Set([...(cur.fields ?? []), ...w.fields])].sort()
        if (w.similarity !== undefined) cur.similarity = w.similarity
      }
      lift.set(target, target)
    }
  }
  return { ids: pageIds, total: ordered.length, providers: used, ...(why ? { why } : {}), ...(mode !== 'lexical' ? { degraded } : {}) }
}

/** Genres present in the viewer's permitted libraries, with item counts. */
export function listGenres(db: DrizzleDB, viewableLibraryIds: string[] | null): Array<{ genre: string; count: number }> {
  return db.all<{ genre: string; count: number }>(sql`
    SELECT g.genre AS genre, count(DISTINCT g.media_item_id) AS count
    FROM media_genres g JOIN media_items mi ON mi.id = g.media_item_id
    WHERE ${scopeClause(viewableLibraryIds)} AND mi.kind IN ('movie', 'show', 'other')
    GROUP BY g.genre COLLATE NOCASE
    ORDER BY count DESC, g.genre ASC
  `)
}
