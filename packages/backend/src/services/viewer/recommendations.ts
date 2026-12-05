import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { allCopiesOf } from '../library/unify'

/**
 * Local, deterministic recommendations.
 *
 * Inputs are only the requesting member's own signals (finished or substantially
 * watched titles, and their watchlist) plus catalog metadata (genres, credits).
 * No other member's activity, no network service, no randomness: the same library
 * and history always give the same list, with a plain-language reason per title.
 */

export interface Recommendation {
  mediaItemId: string
  score: number
  reason: { kind: 'because'; seedId: string; seedTitle: string } | { kind: 'genre'; genre: string }
}

export interface Seed { id: string; title: string; weight: number; source: 'watched' | 'watchlist' }
export interface Features { genres: Set<string>; people: Map<string, number> }

const PERSON_WEIGHT: Record<string, number> = { director: 2, creator: 2, writer: 1, cast: 1 }
const MIN_PROGRESS_RATIO = 0.3
const DAY_MS = 86_400_000

function inList(values: string[]) {
  return sql.join(values.map((v) => sql`${v}`), sql`, `)
}

function scope(ids: string[] | null) {
  if (ids === null) return sql`1 = 1`
  if (ids.length === 0) return sql`1 = 0`
  return sql`mi.library_id IN (${inList(ids)})`
}

/** The member's taste seeds: watched titles (episodes count toward their series) and watchlist. */
export function loadSeeds(db: DrizzleDB, userId: string, viewable: string[] | null, now: number): Seed[] {
  const rows = db.all<{ id: string; title: string; kind: string; show_id: string | null; show_title: string | null; pos: number; dur: number | null; completed: number; updated_at: string }>(sql`
    SELECT mi.id, mi.title, mi.kind, show.id AS show_id, show.title AS show_title,
           w.position_seconds AS pos, w.duration_seconds AS dur, w.completed, w.updated_at
    FROM watch_states w
    JOIN media_items mi ON mi.id = w.media_item_id
    LEFT JOIN media_items season ON season.id = mi.parent_id AND mi.kind = 'episode'
    LEFT JOIN media_items show ON show.id = season.parent_id
    WHERE w.user_id = ${userId} AND ${scope(viewable)}
  `)
  const seeds = new Map<string, Seed>()
  const add = (id: string, title: string, weight: number, source: Seed['source']) => {
    const s = seeds.get(id)
    if (!s || s.weight < weight) seeds.set(id, { id, title, weight, source: s?.source === 'watched' ? 'watched' : source })
  }
  for (const r of rows) {
    const ratio = r.completed ? 1 : r.dur && r.dur > 0 ? r.pos / r.dur : 0
    if (!r.completed && ratio < MIN_PROGRESS_RATIO) continue
    const age = Math.max(0, (now - Date.parse(r.updated_at)) / DAY_MS)
    const recency = 1 / (1 + age / 30)
    if (r.kind === 'episode' && r.show_id) add(r.show_id, r.show_title ?? r.title, recency, 'watched')
    else add(r.id, r.title, recency, 'watched')
  }
  const wl = db.all<{ id: string; title: string; added_at: string }>(sql`
    SELECT mi.id, mi.title, w.added_at FROM watchlist w JOIN media_items mi ON mi.id = w.media_item_id
    WHERE w.user_id = ${userId} AND ${scope(viewable)}
  `)
  for (const r of wl) add(r.id, r.title, 0.5 / (1 + Math.max(0, (now - Date.parse(r.added_at)) / DAY_MS) / 30), 'watchlist')
  return [...seeds.values()]
}

export function loadFeatures(db: DrizzleDB, ids: string[]): Map<string, Features> {
  const out = new Map<string, Features>()
  const get = (id: string) => {
    let f = out.get(id)
    if (!f) { f = { genres: new Set(), people: new Map() }; out.set(id, f) }
    return f
  }
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500)
    for (const g of db.all<{ id: string; genre: string }>(sql`SELECT media_item_id AS id, lower(genre) AS genre FROM media_genres WHERE media_item_id IN (${inList(chunk)})`)) {
      get(g.id).genres.add(g.genre)
    }
    for (const p of db.all<{ id: string; name: string; role: string; sort_order: number }>(sql`SELECT media_item_id AS id, lower(name) AS name, role, sort_order FROM media_people WHERE media_item_id IN (${inList(chunk)})`)) {
      if (p.role === 'cast' && p.sort_order > 20) continue
      const w = PERSON_WEIGHT[p.role] ?? 0
      const f = get(p.id)
      f.people.set(p.name, Math.max(f.people.get(p.name) ?? 0, w))
    }
  }
  return out
}

function genreLabel(db: DrizzleDB, lower: string): string {
  const row = db.get<{ genre: string }>(sql`SELECT genre FROM media_genres WHERE lower(genre) = ${lower} ORDER BY genre LIMIT 1`)
  return row?.genre ?? lower
}

export interface RecommendOptions {
  userId: string
  viewableLibraryIds: string[] | null
  limit?: number
  /** Only titles similar to this seed ("Because you watched …"). */
  seedId?: string
  now?: number
}

export function recommend(db: DrizzleDB, opts: RecommendOptions): Recommendation[] {
  const now = opts.now ?? Date.now()
  const limit = opts.limit ?? 20
  let seeds = loadSeeds(db, opts.userId, opts.viewableLibraryIds, now)
  if (opts.seedId) seeds = seeds.filter((s) => s.id === opts.seedId)
  if (seeds.length === 0) return []

  // Candidates: films and series in permitted libraries, not finished and not a seed.
  const allCandidates = db.all<{ id: string; title: string; year: number | null }>(sql`
    SELECT mi.id, mi.title, mi.year FROM media_items mi
    WHERE mi.kind IN ('movie', 'show') AND ${scope(opts.viewableLibraryIds)}
      AND NOT EXISTS (SELECT 1 FROM watch_states w WHERE w.user_id = ${opts.userId} AND w.media_item_id = mi.id AND w.completed = 1)
      AND NOT EXISTS (SELECT 1 FROM watchlist wl WHERE wl.user_id = ${opts.userId} AND wl.media_item_id = mi.id)
  `)
  // Never suggest another Home's copy of a title the member has already seen.
  const finished = db.all<{ id: string }>(sql`SELECT media_item_id AS id FROM watch_states WHERE user_id = ${opts.userId} AND completed = 1`).map((r) => r.id)
  const seenCopies = allCopiesOf(db, [...new Set([...seeds.map((s) => s.id), ...finished])], opts.viewableLibraryIds)
  const candidates = allCandidates.filter((c) => !seenCopies.has(c.id))
  if (candidates.length === 0) return []

  const features = loadFeatures(db, [...seeds.map((s) => s.id), ...candidates.map((c) => c.id)])

  // Taste profile: weighted genre and person affinities.
  const genreAff = new Map<string, number>()
  const personAff = new Map<string, number>()
  for (const s of seeds) {
    const f = features.get(s.id)
    if (!f) continue
    for (const g of f.genres) genreAff.set(g, (genreAff.get(g) ?? 0) + s.weight)
    for (const [p, w] of f.people) personAff.set(p, (personAff.get(p) ?? 0) + s.weight * w)
  }
  const totalSeedWeight = seeds.reduce((a, s) => a + s.weight, 0) || 1

  const scored: Array<Recommendation & { title: string; year: number | null }> = []
  for (const c of candidates) {
    const f = features.get(c.id)
    if (!f) continue
    let genreScore = 0
    let bestGenre: string | null = null
    let bestGenreVal = 0
    for (const g of f.genres) {
      const v = (genreAff.get(g) ?? 0) / totalSeedWeight
      genreScore += v
      if (v > bestGenreVal || (v === bestGenreVal && bestGenre !== null && g < bestGenre)) { bestGenreVal = v; bestGenre = g }
    }
    if (f.genres.size > 0) genreScore /= Math.sqrt(f.genres.size)
    let personScore = 0
    for (const [p, w] of f.people) personScore += ((personAff.get(p) ?? 0) / totalSeedWeight) * w
    const score = genreScore + 1.5 * personScore
    if (score <= 0) continue

    // Reason: the seed sharing the most with this title, else its strongest genre.
    let bestSeed: Seed | null = null
    let bestOverlap = 0
    for (const s of seeds) {
      const sf = features.get(s.id)
      if (!sf) continue
      let overlap = 0
      for (const g of f.genres) if (sf.genres.has(g)) overlap += 1
      for (const [p, w] of f.people) if (sf.people.has(p)) overlap += 2 * w
      overlap *= s.weight
      if (overlap > bestOverlap || (overlap === bestOverlap && bestSeed && s.id < bestSeed.id)) { bestOverlap = overlap; bestSeed = s }
    }
    const reason: Recommendation['reason'] = bestSeed && (opts.seedId || bestOverlap >= 1.5 * bestSeed.weight)
      ? { kind: 'because', seedId: bestSeed.id, seedTitle: bestSeed.title }
      : { kind: 'genre', genre: genreLabel(db, bestGenre ?? '') }
    scored.push({ mediaItemId: c.id, score: Math.round(score * 1e6) / 1e6, reason, title: c.title, year: c.year })
  }

  scored.sort((a, b) =>
    b.score - a.score
    || (b.year ?? 0) - (a.year ?? 0)
    || a.title.localeCompare(b.title)
    || a.mediaItemId.localeCompare(b.mediaItemId))
  return scored.slice(0, limit).map(({ mediaItemId, score, reason }) => ({ mediaItemId, score, reason }))
}

/** The member's most recent finished titles, used for "Because you watched …" rows. */
export function recentSeeds(db: DrizzleDB, userId: string, viewable: string[] | null, count = 2): Array<{ id: string; title: string }> {
  return loadSeeds(db, userId, viewable, Date.now())
    .filter((s) => s.source === 'watched')
    .sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id))
    .slice(0, count)
    .map(({ id, title }) => ({ id, title }))
}
