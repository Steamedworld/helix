import { sql, type SQL } from 'drizzle-orm'
import type { DrizzleDB } from '../../../db/client'
import { readAssertions, verifyEvidence } from '../classifier'
import { EFF, warmScope } from '../constellation'
import { ensureProfile, getConsent } from '../curator'
import { loadDocs } from '../knowledgeDoc'
import { strongLexicalSearch } from '../lexical'
import { inList, scopeSql, type Scope } from '../scope'
import { similarTitles } from '../similar'
import { planIsEmpty, themeLabel, type Plan } from './planner'
import { TAXONOMY_VERSION } from '../taxonomy'

/**
 * Executes a Plan with a CLOSED set of read-only operations: scoped SQL filters over catalogue facts, theme assertions,
 * scoped lexical search, scoped similar titles, and the member's own consented profile. There is no operation that
 * takes free text as SQL, calls an endpoint, writes, or reaches outside the member's libraries. Scope is a SQL
 * predicate on every path, applied before ranking and before every limit and count.
 */

export interface WhyLine { kind: 'theme' | 'genre' | 'year' | 'runtime' | 'creator' | 'similar' | 'text' | 'unwatched' | 'taste'; text: string; truth: 'fact' | 'inferred'; evidence?: Array<{ field: string; snippet: string }> }
export interface AskMatch { mediaItemId: string; score: number; why: WhyLine[] }
export interface Chip { kind: string; label: string }
export interface AskAnswer {
  mode: 'basic' | 'assisted'
  summary: string
  understood: Chip[]
  unsupported: string[]
  matches: AskMatch[]
  total: number
  relaxations: Array<{ drop: string; total: number }>
  notices: Array<'similar_not_found' | 'personal_needs_consent' | 'nothing_to_look_for' | 'index_warming' | 'runtime_known_only'>
}

const CAND_CAP = 300
const hm = (min: number) => (min % 60 === 0 && min >= 60 ? `${min / 60} h` : `${min} min`)

export function chipsOf(p: Plan, similarTitle?: string): Chip[] {
  const c: Chip[] = []
  for (const t of p.themes) c.push({ kind: 'theme', label: themeLabel(t) })
  for (const g of p.genres) c.push({ kind: 'genre', label: g })
  if (p.yearFrom !== undefined || p.yearTo !== undefined) c.push({ kind: 'year', label: p.yearFrom !== undefined && p.yearTo !== undefined ? (p.yearFrom === p.yearTo ? `${p.yearFrom}` : `${p.yearFrom}–${p.yearTo}`) : p.yearFrom !== undefined ? `${p.yearFrom} or later` : `${p.yearTo} or earlier` })
  if (p.maxMinutes !== undefined) c.push({ kind: 'runtime', label: `Under ${hm(p.maxMinutes)}` })
  if (p.minMinutes !== undefined) c.push({ kind: 'runtime', label: `Over ${hm(p.minMinutes)}` })
  for (const n of p.creators) c.push({ kind: 'creator', label: n })
  if (p.similarTo) c.push({ kind: 'similar', label: `Like ${similarTitle ?? p.similarTo}` })
  if (p.unwatched) c.push({ kind: 'unwatched', label: 'Not seen yet' })
  if (p.personal) c.push({ kind: 'taste', label: 'Your taste' })
  for (const t of p.excludeThemes) c.push({ kind: 'exclude', label: `Without ${themeLabel(t)}` })
  for (const g of p.excludeGenres) c.push({ kind: 'exclude', label: `Without ${g}` })
  if (p.text) c.push({ kind: 'text', label: `Words: ${p.text}` })
  return c
}

interface Row { id: string; ss: number | null }

function resolveSeed(db: DrizzleDB, scope: Scope, title: string): string | null {
  return db.get<{ id: string }>(sql`SELECT mi.id AS id FROM media_items mi WHERE ${scopeSql(scope)} AND mi.kind IN ('movie','show') AND lower(mi.title) = lower(${title}) ORDER BY mi.id LIMIT 1`)?.id ?? null
}

/**
 * The plan's HARD predicates: kind, genres, exclusions, years, length, creators and "not seen". Positive themes, similar-to
 * and free words are soft (they rank) and are not here. Shared by the planner's own candidates and by semantic fusion,
 * so an embedding can never bring back a title the plan excluded.
 */
export function planFilters(plan: Plan, userId: string, strictExclusions = false): SQL[] {
  const where: SQL[] = []
  if (plan.kinds) where.push(sql`mi.kind IN (${inList(plan.kinds)})`)
  if (plan.genres.length) where.push(sql`EXISTS (SELECT 1 FROM media_genres g WHERE g.media_item_id = mi.id AND g.genre IN (${inList(plan.genres)}))`)
  if (plan.excludeGenres.length) where.push(sql`NOT EXISTS (SELECT 1 FROM media_genres g WHERE g.media_item_id = mi.id AND g.genre IN (${inList(plan.excludeGenres)}))`)
  if (plan.yearFrom !== undefined) where.push(sql`mi.year >= ${plan.yearFrom}`)
  if (plan.yearTo !== undefined) where.push(sql`mi.year <= ${plan.yearTo}`)
  if (plan.maxMinutes !== undefined) where.push(sql`mi.runtime_seconds IS NOT NULL AND mi.runtime_seconds <= ${plan.maxMinutes * 60}`)
  if (plan.minMinutes !== undefined) where.push(sql`mi.runtime_seconds IS NOT NULL AND mi.runtime_seconds >= ${plan.minMinutes * 60}`)
  if (plan.creators.length) where.push(sql`EXISTS (SELECT 1 FROM media_people p WHERE p.media_item_id = mi.id AND p.name IN (${inList(plan.creators)}))`)
  if (plan.excludeThemes.length) where.push(sql`NOT EXISTS (SELECT 1 FROM ${EFF} x WHERE x.item = mi.id AND x.theme IN (${inList(plan.excludeThemes)}))`)
  // Strict: a title not yet classified under the current taxonomy cannot be shown to be free of an excluded theme, so it is left out.
  if (plan.excludeThemes.length && strictExclusions) where.push(sql`EXISTS (SELECT 1 FROM intel_classified c WHERE c.media_item_id = mi.id AND c.taxonomy_version = ${TAXONOMY_VERSION})`)
  // Strict: a title that lists no genre at all cannot be shown to be free of an excluded genre, so it is left out (and runPlan says so).
  if (plan.excludeGenres.length && strictExclusions) where.push(sql`EXISTS (SELECT 1 FROM media_genres g0 WHERE g0.media_item_id = mi.id)`)
  if (plan.unwatched) where.push(sql`NOT EXISTS (SELECT 1 FROM watch_states w WHERE w.user_id = ${userId} AND w.media_item_id = mi.id AND w.completed = 1)`)
  return where
}

async function candidates(db: DrizzleDB, scope: Scope, userId: string, plan: Plan, limit: number, seeds?: { simIds: Map<string, number> | null; lex: Map<string, { score: number; terms: string[] }> | null }, strictExclusions = false): Promise<{ rows: Row[]; total: number }> {
  const where: SQL[] = [scopeSql(scope), sql`mi.kind IN ('movie', 'show')`, ...planFilters(plan, userId, strictExclusions)]
  const structural = plan.themes.length > 0 || plan.genres.length > 0 || plan.creators.length > 0 || !!plan.similarTo || plan.yearFrom !== undefined || plan.yearTo !== undefined || plan.maxMinutes !== undefined || plan.minMinutes !== undefined
  if (seeds?.simIds) where.push(seeds.simIds.size ? sql`mi.id IN (${inList([...seeds.simIds.keys()])})` : sql`1 = 0`)
  if (seeds?.lex && !structural) where.push(seeds.lex.size ? sql`mi.id IN (${inList([...seeds.lex.keys()])})` : sql`1 = 0`)
  const need = plan.themeMode === 'any' ? 1 : plan.themes.length
  const themeJoin = plan.themes.length ? sql`JOIN (SELECT item, count(DISTINCT theme) AS n, sum(s) AS ss FROM ${EFF} WHERE theme IN (${inList(plan.themes)}) AND s >= 0.4 GROUP BY item) t ON t.item = mi.id` : sql``
  const themeWhere = plan.themes.length ? sql` AND t.n >= ${need}` : sql``
  const sel = plan.themes.length ? sql`t.ss` : sql`NULL`
  const w = sql.join(where, sql` AND `)
  const total = db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_items mi ${themeJoin} WHERE ${w}${themeWhere}`)?.n ?? 0
  const rows = limit > 0 ? db.all<Row>(sql`SELECT mi.id AS id, ${sel} AS ss FROM media_items mi ${themeJoin} WHERE ${w}${themeWhere} ORDER BY ${plan.themes.length ? sql`t.ss DESC,` : sql``} mi.id ASC LIMIT ${Math.min(limit, CAND_CAP)}`) : []
  return { rows, total }
}

type Drop = { key: string; label: string; apply: (p: Plan) => Plan }
function drops(p: Plan): Drop[] {
  const d: Drop[] = []
  if (p.maxMinutes !== undefined || p.minMinutes !== undefined) d.push({ key: 'runtime', label: 'the length limit', apply: (x) => ({ ...x, maxMinutes: undefined, minMinutes: undefined }) })
  if (p.yearFrom !== undefined || p.yearTo !== undefined) d.push({ key: 'year', label: 'the years', apply: (x) => ({ ...x, yearFrom: undefined, yearTo: undefined }) })
  if (p.genres.length) d.push({ key: 'genre', label: 'the genre', apply: (x) => ({ ...x, genres: [] }) })
  if (p.creators.length) d.push({ key: 'creator', label: 'the creator', apply: (x) => ({ ...x, creators: [] }) })
  if (p.themes.length > 1) d.push({ key: 'themes', label: 'one of the themes', apply: (x) => ({ ...x, themeMode: 'any' }) })
  if (p.excludeThemes.length || p.excludeGenres.length) d.push({ key: 'exclude', label: 'the exclusions', apply: (x) => ({ ...x, excludeThemes: [], excludeGenres: [] }) })
  if (p.unwatched) d.push({ key: 'unwatched', label: '“not seen yet”', apply: (x) => ({ ...x, unwatched: false }) })
  if (p.text && (p.themes.length || p.genres.length)) d.push({ key: 'text', label: 'the extra words', apply: (x) => ({ ...x, text: '' }) })
  return d
}

/**
 * `offset` and `maxLimit` exist for interpreted ordinary search. Exclusions are strict everywhere by default (a title that cannot be checked
 * against an excluded genre or theme is left out and the gap is disclosed); `strictExclusions: false` exists only for tests of the old behaviour.
 */
export async function runPlan(db: DrizzleDB, scope: Scope, userId: string, plan: Plan, opts: { limit?: number; mode?: 'basic' | 'assisted'; now?: number; offset?: number; maxLimit?: number; strictExclusions?: boolean } = {}): Promise<AskAnswer> {
  const limit = Math.max(1, Math.min(Math.min(opts.maxLimit ?? 24, 60), opts.limit ?? 12))
  const offset = Math.max(0, Math.min(CAND_CAP, opts.offset ?? 0))
  const strict = opts.strictExclusions !== false
  const mode = opts.mode ?? 'basic'
  const notices: AskAnswer['notices'] = []
  if (planIsEmpty(plan)) {
    return { mode, summary: 'I could not find anything to look for in that. Try a theme, a genre, a year, a creator, a length, or “like” and a title.', understood: [], unsupported: plan.unsupported, matches: [], total: 0, relaxations: [], notices: ['nothing_to_look_for'] }
  }
  const warm = await warmScope(db, scope)
  if (warm.remaining > 0) notices.push('index_warming')

  // similar-to: the seed is re-resolved against the CURRENT scope every turn
  let simIds: Map<string, number> | null = null
  let seedTitle: string | undefined
  if (plan.similarTo) {
    const seed = resolveSeed(db, scope, plan.similarTo)
    if (!seed) { notices.push('similar_not_found'); simIds = new Map() } else {
      seedTitle = plan.similarTo
      const hits = (await similarTitles(db, scope, seed, 60)) ?? []
      simIds = new Map(hits.map((h) => [h.mediaItemId, h.score]))
    }
  }
  // free words: scoped lexical search; they filter only when nothing structural was asked
  let lex: Map<string, { score: number; terms: string[] }> | null = null
  if (plan.text) {
    const hits = strongLexicalSearch(db, plan.text, { scope, limit: 100 })
    lex = new Map(hits.map((h) => [h.mediaItemId, { score: h.score, terms: h.terms }]))
  }
  const { rows, total } = await candidates(db, scope, userId, plan, 200, { simIds, lex }, strict)
  // Titles with no genre information cannot be checked against an excluded genre: said out loud, never silently included.
  const unsupported = [...plan.unsupported]
  if (strict && plan.excludeGenres.length) {
    const gaps = db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_items mi WHERE ${sql.join([scopeSql(scope), sql`mi.kind IN ('movie', 'show')`, ...planFilters({ ...plan, excludeGenres: [] }, userId, true), sql`NOT EXISTS (SELECT 1 FROM media_genres g1 WHERE g1.media_item_id = mi.id)`], sql` AND `)}`)?.n ?? 0
    if (gaps > 0 && !unsupported.includes('genre_gaps')) unsupported.push('genre_gaps')
  }

  // taste: only with the member's consent, only their own profile
  let taste: { themes: Map<string, number>; genres: Map<string, number> } | null = null
  if (plan.personal) {
    if (await getConsent(db, userId)) {
      const built = await ensureProfile(db, scope, userId, opts.now)
      if (built && built.profile.seedCount > 0) taste = { themes: new Map(built.profile.themes.map((t) => [t.id, t.weight])), genres: new Map(built.profile.genres.map((g) => [g.name, g.weight])) }
    } else notices.push('personal_needs_consent')
  }

  const ids = rows.map((r) => r.id)
  const assertions = new Map<string, ReturnType<typeof readAssertions>>()
  for (const a of readAssertions(db, ids)) assertions.set(a.mediaItemId, [...(assertions.get(a.mediaItemId) ?? []), a])
  const genreOf = new Map<string, string[]>()
  if (ids.length) for (const g of db.all<{ id: string; genre: string }>(sql`SELECT media_item_id AS id, genre FROM media_genres WHERE media_item_id IN (${inList(ids)}) ORDER BY media_item_id, genre`)) genreOf.set(g.id, [...(genreOf.get(g.id) ?? []), g.genre])
  const maxLex = Math.max(1e-9, ...[...(lex?.values() ?? [])].map((v) => v.score))
  const scored = rows.map((r) => {
    let s = r.ss ?? 0
    if (simIds) s += simIds.get(r.id) ?? 0
    if (lex) s += (lex.get(r.id)?.score ?? 0) / maxLex
    if (taste) {
      for (const a of assertions.get(r.id) ?? []) s += 0.3 * (taste.themes.get(a.themeId) ?? 0) * a.strength
      for (const g of genreOf.get(r.id) ?? []) s += 0.1 * (taste.genres.get(g.toLowerCase()) ?? 0)
    }
    return { id: r.id, score: Math.round(s * 1e6) / 1e6 }
  }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(offset, offset + limit)

  // explanations come from the stored facts of the items actually returned
  const top = scored.map((s) => s.id)
  const docs = new Map(loadDocs(db, top).map((d) => [d.id, d]))
  const meta = new Map(top.length ? db.all<{ id: string; year: number | null; secs: number | null }>(sql`SELECT id, year, runtime_seconds AS secs FROM media_items WHERE id IN (${inList(top)})`).map((r) => [r.id, r]) : [])
  if (plan.maxMinutes !== undefined || plan.minMinutes !== undefined) notices.push('runtime_known_only')
  const matches: AskMatch[] = scored.map((s) => {
    const why: WhyLine[] = []
    const d = docs.get(s.id)
    for (const t of plan.themes) {
      const a = (assertions.get(s.id) ?? []).find((x) => x.themeId === t)
      if (!a) continue
      const ev = a.provenance === 'admin' ? [] : (d ? a.evidence.filter((e) => verifyEvidence(d, e)).slice(0, 2).map((e) => ({ field: e.field, snippet: e.snippet })) : [])
      if (a.provenance === 'admin' || ev.length) why.push({ kind: 'theme', text: a.provenance === 'admin' ? `An administrator confirmed “${themeLabel(t)}”.` : `Tagged “${themeLabel(t)}”, inferred from its description.`, truth: 'inferred', evidence: ev })
    }
    const gs = genreOf.get(s.id) ?? []
    for (const g of plan.genres) if (gs.includes(g)) why.push({ kind: 'genre', text: `Genre: ${g}.`, truth: 'fact' })
    const m = meta.get(s.id)
    if ((plan.yearFrom !== undefined || plan.yearTo !== undefined) && m?.year) why.push({ kind: 'year', text: `Released ${m.year}.`, truth: 'fact' })
    if ((plan.maxMinutes !== undefined || plan.minMinutes !== undefined) && m?.secs) why.push({ kind: 'runtime', text: `Runs ${Math.round(m.secs / 60)} min.`, truth: 'fact' })
    for (const c of plan.creators) if (d && [...d.directors, ...d.cast].includes(c)) why.push({ kind: 'creator', text: `Credits ${c}.`, truth: 'fact' })
    if (seedTitle && simIds?.has(s.id)) why.push({ kind: 'similar', text: `Similar to ${seedTitle} (${simIds.get(s.id)! > 0 ? 'by shared genres and credits, or meaning when a model is serving' : 'related'}).`, truth: 'inferred' })
    const lx = lex?.get(s.id)
    if (lx?.terms.length) why.push({ kind: 'text', text: `Matches your words: ${lx.terms.slice(0, 4).join(', ')}.`, truth: 'fact' })
    if (plan.unwatched) why.push({ kind: 'unwatched', text: 'You have not finished it.', truth: 'fact' })
    if (taste) why.push({ kind: 'taste', text: 'Fits themes and genres you tend to watch (private to you).', truth: 'inferred' })
    return { mediaItemId: s.id, score: s.score, why }
  })

  // when nothing (or little) fits, say which single relaxation would help, with scope-local counts
  const relaxations: AskAnswer['relaxations'] = []
  if (total < 3) {
    for (const d of drops(plan)) {
      const t = (await candidates(db, scope, userId, d.apply(plan), 0, { simIds, lex }, strict)).total
      if (t > total) relaxations.push({ drop: d.label, total: t })
    }
    relaxations.sort((a, b) => b.total - a.total || a.drop.localeCompare(b.drop))
    relaxations.splice(3)
  }

  const understood = chipsOf(plan, seedTitle)
  const what = understood.filter((c) => c.kind !== 'text').map((c) => c.label).join(', ')
  const summary = total > 0
    ? `${total === 1 ? '1 title matches' : `${total} titles match`}${what ? `: ${what}` : ''}.${total > matches.length ? ` Showing the best ${matches.length}.` : ''}`
    : `Nothing in the libraries you can see matches all of that${relaxations.length ? `. Closest: without ${relaxations[0].drop}, ${relaxations[0].total} ${relaxations[0].total === 1 ? 'title' : 'titles'}` : ''}.`
  return { mode, summary, understood, unsupported, matches, total, relaxations, notices }
}
