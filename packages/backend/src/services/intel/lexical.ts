import { sql, type SQL } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { searchIndexAvailable } from '../library/searchIndex'
import { loadDocs, type KnowledgeDoc } from './knowledgeDoc'
import { scopeSql, type Scope } from './scope'

/**
 * Strong lexical retrieval (benchmark baseline B1, and the lexical leg of hybrid search).
 *
 * Differences from the shipped search (B0):
 *  - OR semantics with stopword removal and light stemming, so natural-language queries match;
 *  - BM25-style scoring computed here from SCOPE-LOCAL statistics (document count, document
 *    frequency, average length are all measured over the viewer's authorised libraries only),
 *    so hidden items cannot influence the ranking;
 *  - the viewer's scope and filters are SQL predicates applied before any candidate cap;
 *  - fully deterministic: ties break on item id.
 * FTS5 is used only to decide membership (a per-row property), never for ranking.
 */

const STOPWORDS = new Set((
  'a an and are as at be but by for from how i in into is it its of on or that the their them then there these they this to was were what when where which who why will with without about film films movie movies show shows series ' +
  'el la los las un una unos unas y o de del en que es por con para su sus al lo se ' +
  'le les des du et ou une dans pour sur qui est au aux ' +
  'der die das ein eine und oder mit von zu im ist den dem ' +
  'il lo gli un uno una e o di da in con per su che ' +
  'um uma os as e ou do da dos das em com para que'
).split(/\s+/))

const FIELD_WEIGHT = { title: 3, original: 2.5, genres: 1.5, people: 1.5, overview: 1 } as const
const K1 = 1.2
const B = 0.75
const MAX_TERMS = 12
const MAX_CANDIDATES = 3000

export function foldToken(t: string): string {
  return t.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()
}

export function tokenize(input: string): string[] {
  return (input.normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? []).map(foldToken).filter(Boolean)
}

/** Light English/Romance plural and suffix stripping; the result is used as a prefix. */
export function stemOf(t: string): string {
  if (t.length <= 4) return t
  for (const [suffix, rep] of [['ies', 'y'], ['ing', ''], ['ed', ''], ['es', ''], ['s', '']] as const) {
    if (t.endsWith(suffix) && t.length - suffix.length >= 3) return t.slice(0, t.length - suffix.length) + rep
  }
  return t
}

export interface QueryTerms { terms: string[]; fts: string | null }

export function queryTerms(query: string): QueryTerms {
  const all = tokenize(query)
  let kept = all.filter((t) => !STOPWORDS.has(t))
  if (kept.length === 0) kept = all
  const terms = [...new Set(kept.map(stemOf))].slice(0, MAX_TERMS)
  if (terms.length === 0) return { terms, fts: null }
  const fts = terms.map((t) => (t.length >= 3 ? `"${t}"*` : `"${t}"`)).join(' OR ')
  return { terms, fts }
}

export interface LexHit { mediaItemId: string; score: number; terms: string[]; fields: string[]; /** The query is exactly this item's title or original title. */ exact: boolean }

const SEARCHABLE = sql`mi.kind IN ('movie','show','episode','other','track','album')`

function matches(token: string, term: string): boolean {
  return term.length >= 3 ? token.startsWith(term) : token === term
}

function countIn(tokens: string[], term: string): number {
  let n = 0
  for (const t of tokens) if (matches(t, term)) n++
  return n
}

export interface LexicalContext {
  scope: Scope
  /** Extra predicates (genre, year, person, …) applied before the candidate cap. Must reference alias `mi`. */
  filters?: SQL[]
  limit: number
}

export function strongLexicalSearch(db: DrizzleDB, query: string, ctx: LexicalContext): LexHit[] {
  const { terms, fts } = queryTerms(query)
  if (!fts || !searchIndexAvailable(db)) return []
  const scope = scopeSql(ctx.scope)
  const filterSql = ctx.filters?.length ? sql` AND ${sql.join(ctx.filters, sql` AND `)}` : sql``

  // Membership: FTS5 decides which rows contain any term; scope and filters are SQL predicates, capped by id.
  let candidates: string[]
  try {
    candidates = db.all<{ id: string }>(sql`
      SELECT mi.id AS id FROM media_search s JOIN media_items mi ON mi.id = s.media_item_id
      WHERE media_search MATCH ${fts} AND ${SEARCHABLE} AND ${scope}${filterSql}
      ORDER BY mi.id LIMIT ${MAX_CANDIDATES}
    `).map((r) => r.id)
  } catch {
    return []
  }
  if (candidates.length === 0) return []

  // Scope-local statistics.
  const stats = db.get<{ n: number; avg: number | null }>(sql`
    SELECT count(*) AS n,
           avg(length(mi.title) + coalesce(length(mi.original_title), 0) + coalesce(length(mi.overview), 0)) AS avg
    FROM media_items mi WHERE ${SEARCHABLE} AND ${scope}
  `)
  const N = stats?.n ?? 0
  const avgdl = Math.max(1, stats?.avg ?? 1)
  const idf = new Map<string, number>()
  for (const term of terms) {
    const q = term.length >= 3 ? `"${term}"*` : `"${term}"`
    let df = 0
    try {
      df = db.get<{ n: number }>(sql`
        SELECT count(*) AS n FROM media_search s JOIN media_items mi ON mi.id = s.media_item_id
        WHERE media_search MATCH ${q} AND ${SEARCHABLE} AND ${scope}
      `)?.n ?? 0
    } catch { df = 0 }
    idf.set(term, Math.log(1 + (N - df + 0.5) / (df + 0.5)))
  }

  const docs = loadDocs(db, candidates)
  const normTitleQuery = tokenize(query).join(' ')
  const hits: LexHit[] = []
  for (const d of docs) {
    const fields: Record<keyof typeof FIELD_WEIGHT, string[]> = {
      title: tokenize(d.title),
      original: tokenize(d.originalTitle),
      genres: tokenize(d.genres.join(' ')),
      people: tokenize([...d.directors, ...d.cast].join(' ')),
      overview: tokenize(d.overview),
    }
    const dl = d.title.length + d.originalTitle.length + d.overview.length
    let score = 0
    const matched = new Set<string>()
    const matchedFields = new Set<string>()
    for (const term of terms) {
      let tf = 0
      for (const f of Object.keys(FIELD_WEIGHT) as Array<keyof typeof FIELD_WEIGHT>) {
        const c = countIn(fields[f], term)
        if (c > 0) { tf += FIELD_WEIGHT[f] * c; matchedFields.add(f) }
      }
      if (tf === 0) continue
      matched.add(term)
      score += (idf.get(term) ?? 0) * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + B * (dl / avgdl))))
    }
    if (matched.size === 0) continue
    score *= 0.6 + 0.4 * (matched.size / terms.length)
    const exact = !!normTitleQuery && (fields.title.join(' ') === normTitleQuery || fields.original.join(' ') === normTitleQuery)
    if (exact) score += 10
    hits.push({ mediaItemId: d.id, score, terms: [...matched].sort(), fields: [...matchedFields].sort(), exact })
  }
  hits.sort((a, b) => b.score - a.score || (a.mediaItemId < b.mediaItemId ? -1 : 1))
  return hits.slice(0, ctx.limit)
}

export type { KnowledgeDoc }
