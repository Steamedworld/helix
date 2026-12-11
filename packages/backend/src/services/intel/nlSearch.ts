import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { normalizeQuery, planQuery, themeLabel, type Plan } from './ask/planner'
import { planFilters, runPlan, type AskAnswer, type WhyLine } from './ask/execute'
import { intelCandidates } from './search'
import { strongLexicalSearch } from './lexical'
import { inList, scopeSql, type Scope } from './scope'

/**
 * Interpreted ordinary search (Wave VIII final refinement).
 *
 * The search box keeps its fast paths: a query that names a title or a credited person the member can see is searched by
 * words, exactly as before. Only a query that reads as a discovery request ("grief dramas from the 1990s without war") is
 * handed to the deterministic Ask Helix planner. No model, no network, no writes to member data; every lookup is scoped.
 *
 * Every constraint the planner recognises is shown back as a chip the member can remove or adjust. Constraints the
 * catalogue cannot answer (mood, country, language, ...) are disclosed, never guessed.
 */

export type SearchIntent = 'known_item' | 'creator' | 'lexical' | 'discovery'
export interface IntentResult { intent: SearchIntent; reason: string; plan?: Plan }

export interface NlChip { id: string; kind: 'theme' | 'genre' | 'year' | 'runtime' | 'creator' | 'similar' | 'unwatched' | 'taste' | 'exclude' | 'kind' | 'text'; label: string }
export interface Interpretation {
  intent: 'discovery'
  summary: string
  understood: NlChip[]
  /** Chip ids the member removed (echoed so a client can offer to put them back). */
  removed: string[]
  unsupported: AskAnswer['unsupported']
  notices: AskAnswer['notices']
  relaxations: AskAnswer['relaxations']
}

export interface Adjust { yearFrom?: number; yearTo?: number; maxMinutes?: number; minMinutes?: number }

/** Words that mark a request for discovery rather than a title or name (folded, four languages). */
const DISCOVERY_CUES = [
  'movies', 'movie', 'films', 'film', 'shows', 'show', 'series', 'something', 'anything', 'about', 'with', 'featuring', 'set in', 'recommend', 'suggest', 'find', 'show me', 'starring', 'directed by', 'by',
  'peliculas', 'pelicula', 'algo', 'sobre', 'con', 'quiero', 'busco', 'muestrame',
  'quelque chose', 'sur', 'avec', 'cherche', 'montre moi',
  'filme', 'etwas', 'uber', 'mit', 'suche', 'zeig mir',
]
const hasWord = (q: string, w: string) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/ /g, '\\s+')}(?![\\p{L}\\p{N}])`, 'u').test(q)
const containsPhrase = (hay: string, needle: string) => needle.length > 0 && (` ${hay} `).includes(` ${needle} `)

function titleCovers(db: DrizzleDB, scope: Scope, nq: string): boolean {
  const qNoYear = nq.replace(/(?<![\p{N}])(?:18|19|20)\d{2}(?![\p{N}])/gu, ' ').replace(/\s+/g, ' ').trim()
  const targets = [...new Set([nq, qNoYear].filter((x) => x.length >= 2))]
  if (!targets.length) return false
  // exact title (or original title), case-insensitive, inside scope
  const exact = db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_items mi WHERE ${scopeSql(scope)} AND mi.kind IN ('movie','show','other') AND (lower(mi.title) IN (${sql.join(targets.map((t) => sql`${t}`), sql`, `)}) OR lower(coalesce(mi.original_title, '')) IN (${sql.join(targets.map((t) => sql`${t}`), sql`, `)}))`)
  if ((exact?.n ?? 0) > 0) return true
  // a visible title that contains the whole query as a phrase ("dark knight" -> "The Dark Knight"); accent-folded
  const hits = strongLexicalSearch(db, qNoYear || nq, { scope, limit: 10 })
  const ids = hits.map((h) => h.mediaItemId)
  const titles = ids.length ? db.all<{ t: string; o: string | null }>(sql`SELECT title AS t, original_title AS o FROM media_items mi WHERE mi.id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)}) AND ${scopeSql(scope)}`) : []
  return titles.some((r) => targets.some((t) => containsPhrase(normalizeQuery(r.t), t) || (r.o ? containsPhrase(normalizeQuery(r.o), t) : false)))
}

function namesPerson(db: DrizzleDB, scope: Scope, nq: string): boolean {
  if (nq.split(' ').length < 2 || nq.length > 80) return false
  const longest = nq.split(' ').sort((a, b) => b.length - a.length)[0]
  const rows = db.all<{ name: string }>(sql`SELECT DISTINCT p.name AS name FROM media_people p JOIN media_items mi ON mi.id = p.media_item_id WHERE ${scopeSql(scope)} AND (lower(p.name) = ${nq} OR lower(p.name) LIKE ${`%${longest.replace(/[\\%_]/g, (c) => `\\${c}`)}%`} ESCAPE '\\') LIMIT 50`)
  return rows.some((r) => normalizeQuery(r.name) === nq)
}

/** Constraint kinds the planner recognised (not counting leftover words). */
export function signalsOf(p: Plan): string[] {
  const s: string[] = []
  if (p.themes.length) s.push('theme')
  if (p.genres.length) s.push('genre')
  if (p.creators.length) s.push('creator')
  if (p.yearFrom !== undefined || p.yearTo !== undefined) s.push('year')
  if (p.maxMinutes !== undefined || p.minMinutes !== undefined) s.push('runtime')
  if (p.excludeThemes.length || p.excludeGenres.length || p.unapplied?.length) s.push('exclude')
  if (p.similarTo) s.push('similar')
  if (p.unwatched) s.push('unwatched')
  return s
}

/**
 * Deterministic intent: title and name first (the fast paths), then the planner. Discovery needs real structure:
 * an exclusion, a "like <title>", "not seen", a year or length, two or more recognised constraints, one constraint with a
 * discovery word, or an unsupported constraint in a multi-word query (so it can be disclosed instead of silently dropped).
 */
export function classifyIntent(db: DrizzleDB, scope: Scope, raw: string): IntentResult {
  const nq = normalizeQuery(raw.slice(0, 200)).toLowerCase()
  if (!nq) return { intent: 'lexical', reason: 'empty' }
  const nWords = nq.split(' ').length
  if (titleCovers(db, scope, nq)) return { intent: 'known_item', reason: 'title' }
  if (namesPerson(db, scope, nq)) return { intent: 'creator', reason: 'person' }
  if (nWords < 2) return { intent: 'lexical', reason: 'single_word' }
  const plan = planQuery(db, scope, raw)
  const sig = signalsOf(plan)
  const strong = sig.some((x) => x === 'exclude' || x === 'similar' || x === 'unwatched' || x === 'year' || x === 'runtime')
  const cue = DISCOVERY_CUES.some((c) => hasWord(nq, c))
  if (strong || sig.length >= 2 || (sig.length === 1 && cue) || (plan.unsupported.length > 0 && (sig.length > 0 || cue || nWords >= 3))) {
    return { intent: 'discovery', reason: strong ? 'structural' : sig.length >= 2 ? 'constraints' : sig.length === 1 ? 'constraint_with_cue' : 'unsupported', plan }
  }
  return { intent: 'lexical', reason: 'no_structure' }
}

const hm = (min: number) => (min % 60 === 0 && min >= 60 ? `${min / 60} h` : `${min} min`)

export function chipsFor(p: Plan): NlChip[] {
  const c: NlChip[] = []
  for (const t of p.themes) c.push({ id: `theme:${t}`, kind: 'theme', label: themeLabel(t) })
  for (const g of p.genres) c.push({ id: `genre:${g}`, kind: 'genre', label: g })
  if (p.kinds?.length === 1) c.push({ id: 'kind', kind: 'kind', label: p.kinds[0] === 'show' ? 'Series' : 'Films' })
  if (p.yearFrom !== undefined || p.yearTo !== undefined) c.push({ id: 'year', kind: 'year', label: p.yearFrom !== undefined && p.yearTo !== undefined ? (p.yearFrom === p.yearTo ? `${p.yearFrom}` : `${p.yearFrom}–${p.yearTo}`) : p.yearFrom !== undefined ? `${p.yearFrom} or later` : `${p.yearTo} or earlier` })
  if (p.maxMinutes !== undefined && p.minMinutes !== undefined) c.push({ id: 'runtime', kind: 'runtime', label: `${hm(p.minMinutes)} to ${hm(p.maxMinutes)}` })
  else if (p.maxMinutes !== undefined) c.push({ id: 'runtime', kind: 'runtime', label: `Under ${hm(p.maxMinutes)}` })
  else if (p.minMinutes !== undefined) c.push({ id: 'runtime', kind: 'runtime', label: `Over ${hm(p.minMinutes)}` })
  for (const n of p.creators) c.push({ id: `creator:${n}`, kind: 'creator', label: n })
  if (p.similarTo) c.push({ id: 'similar', kind: 'similar', label: `Like ${p.similarTo}` })
  if (p.unwatched) c.push({ id: 'unwatched', kind: 'unwatched', label: 'Not seen yet' })
  if (p.personal) c.push({ id: 'taste', kind: 'taste', label: 'Your taste' })
  for (const t of p.excludeThemes) c.push({ id: `exclude-theme:${t}`, kind: 'exclude', label: `Without ${themeLabel(t)}` })
  for (const g of p.excludeGenres) c.push({ id: `exclude-genre:${g}`, kind: 'exclude', label: `Without ${g}` })
  if (p.text) c.push({ id: 'text', kind: 'text', label: `Words: ${p.text}` })
  return c
}

/** Remove the chips the member took off, then apply their adjustments. Unknown ids are ignored. */
export function applyEdits(p: Plan, removed: readonly string[], adjust: Adjust): Plan {
  const r = new Set(removed)
  const out: Plan = {
    ...p,
    themes: p.themes.filter((t) => !r.has(`theme:${t}`)),
    genres: p.genres.filter((g) => !r.has(`genre:${g}`)),
    creators: p.creators.filter((n) => !r.has(`creator:${n}`)),
    excludeThemes: p.excludeThemes.filter((t) => !r.has(`exclude-theme:${t}`)),
    excludeGenres: p.excludeGenres.filter((g) => !r.has(`exclude-genre:${g}`)),
    kinds: r.has('kind') ? undefined : p.kinds,
    similarTo: r.has('similar') ? undefined : p.similarTo,
    unwatched: r.has('unwatched') ? false : p.unwatched,
    personal: r.has('taste') ? false : p.personal,
    text: r.has('text') ? '' : p.text,
    yearFrom: r.has('year') ? undefined : p.yearFrom,
    yearTo: r.has('year') ? undefined : p.yearTo,
    maxMinutes: r.has('runtime') ? undefined : p.maxMinutes,
    minMinutes: r.has('runtime') ? undefined : p.minMinutes,
  }
  if (adjust.yearFrom !== undefined) out.yearFrom = adjust.yearFrom
  if (adjust.yearTo !== undefined) out.yearTo = adjust.yearTo
  if (adjust.maxMinutes !== undefined) out.maxMinutes = adjust.maxMinutes
  if (adjust.minMinutes !== undefined) out.minMinutes = adjust.minMinutes
  if (out.themes.length < 2) out.themeMode = 'all'
  return out
}

export interface InterpretedResult { ids: string[]; total: number; reasons: Map<string, WhyLine[]>; interpretation: Interpretation; usedText: boolean; usedSemantic?: boolean; degraded?: string | null }

/** Candidate budget per list for semantic fusion, and the RRF constant. Pre-registered for the final E5 evaluation. */
export const FUSION = { listDepth: 60, rrfK: 60 } as const

/**
 * Run a discovery plan as an ordinary search page. Exclusions are strict: unclassified titles never pass a theme exclusion.
 * With `semantic`, the planner's ranked list is fused (reciprocal rank, k = 60, ties by id) with a semantic list drawn from
 * the SAME scope under the SAME hard predicates (planFilters), using whatever embedding provider the Home has configured.
 * When meaning is unavailable the planner's page is returned with `degraded` set: nothing is guessed in its place.
 */
export async function runInterpreted(db: DrizzleDB, scope: Scope, userId: string, plan: Plan, removed: string[], adjust: Adjust, page: { limit: number; offset: number }, restrictKind?: 'movie' | 'show', opts: { semantic?: boolean; queryText?: string } = {}): Promise<InterpretedResult> {
  const edited = applyEdits(plan, removed, adjust)
  // a Films or Series view narrows the request; the chips still say what the words asked for
  const run = restrictKind ? { ...edited, kinds: [restrictKind] } : edited
  const interpretation = (ans: AskAnswer): Interpretation => ({ intent: 'discovery', summary: ans.summary, understood: chipsFor(edited), removed: [...new Set(removed)].filter((id) => chipsFor(plan).some((c) => c.id === id)), unsupported: ans.unsupported, notices: ans.notices, relaxations: ans.relaxations })
  if (!opts.semantic) {
    const ans = await runPlan(db, scope, userId, run, { limit: page.limit, offset: page.offset, maxLimit: 60, strictExclusions: true })
    return { ids: ans.matches.map((m) => m.mediaItemId), total: ans.total, reasons: new Map(ans.matches.map((m) => [m.mediaItemId, m.why])), usedText: !!edited.text, interpretation: interpretation(ans) }
  }
  const depth = FUSION.listDepth
  const ans = await runPlan(db, scope, userId, run, { limit: depth, offset: 0, maxLimit: depth, strictExclusions: true })
  const plannerIds = ans.matches.map((m) => m.mediaItemId)
  const kinds = run.kinds ?? ['movie', 'show']
  const sem = await intelCandidates(db, (opts.queryText ?? '').slice(0, 200), 'semantic', { scope, filters: [sql`mi.kind IN (${inList(kinds)})`, ...planFilters(run, userId, true)], limit: depth })
  // An exclusion the planner could not read is not enforced, so nothing inferred is added on top of the planner's own strict list.
  const semIds = sem.degraded || run.unapplied?.length ? [] : sem.ranked.map((h) => h.mediaItemId).slice(0, depth)
  const scores = new Map<string, number>()
  for (const list of [plannerIds, semIds]) list.forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (FUSION.rrfK + i + 1)))
  const fused = [...scores.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map((x) => x[0])
  const reasons = new Map(ans.matches.map((m) => [m.mediaItemId, m.why]))
  for (const id of semIds) if (!reasons.has(id)) reasons.set(id, [{ kind: 'text', text: 'Close in meaning to your request (inferred by the local model).', truth: 'inferred' }])
  else if (!reasons.get(id)!.some((w) => w.text.startsWith('Close in meaning'))) reasons.set(id, [...reasons.get(id)!, { kind: 'text', text: 'Close in meaning to your request (inferred by the local model).', truth: 'inferred' }])
  const pageIds = fused.slice(page.offset, page.offset + page.limit)
  return { ids: pageIds, total: fused.length, reasons: new Map(pageIds.map((id) => [id, reasons.get(id) ?? []])), usedText: !!edited.text, usedSemantic: semIds.length > 0, degraded: sem.degraded, interpretation: interpretation(ans) }
}
