import { createHash } from 'crypto'
import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { getPreferences, registerPreferenceField, registerPreferenceListener, PreferenceValidationError } from '../viewer/preferences'
import { loadSeeds, loadFeatures, type Seed, type Features } from '../viewer/recommendations'
import { allCopiesOf } from '../library/unify'
import { readAssertions, verifyEvidence, type ReadAssertion } from './classifier'
import { EFF, listThemes, scopeStamp, warmScope } from './constellation'
import { loadDocs, type KnowledgeDoc } from './knowledgeDoc'
import { inList, scopeSql, type Scope } from './scope'
import { THEMES_V1, TAXONOMY_VERSION } from './taxonomy'

/**
 * Personal Curator. Opt-in, private, explainable, and deterministic (no model, no randomness).
 *
 * - Viewing history is used ONLY when the member has turned on `curatorUsesHistory` (default off). Without it the
 *   curator offers catalogue-based starting points and says so.
 * - Only the member's own signals are read; never another member's.
 * - The taste profile is weights over themes, genres and creators (no titles, no timestamps). It is stored privately,
 *   valid only under the exact key it was built with, and deleted on opt-out, reset, or loss of the member.
 * - Every suggestion carries a plain reason, labelled as fact (catalogue) or inferred (themes), with evidence for themes.
 */

export const CURATOR_PREF = 'curatorUsesHistory'
const TOP = 12

registerPreferenceField(CURATOR_PREF, false, (v) => {
  if (typeof v !== 'boolean') throw new PreferenceValidationError(`${CURATOR_PREF} must be true or false`)
  return v
})
// Opt-out removes the stored profile immediately, not at the next read.
registerPreferenceListener((db, userId, _prev, next) => {
  if ((next as unknown as Record<string, unknown>)[CURATOR_PREF] !== true) resetProfile(db, userId)
})

export interface Profile {
  seedCount: number
  themes: Array<{ id: string; weight: number }>
  genres: Array<{ name: string; weight: number }>
  creators: Array<{ name: string; weight: number }>
}

export type PickReason =
  | { kind: 'theme'; themeId: string; themeLabel: string; becauseTitles: Array<{ id: string; title: string }> }
  | { kind: 'creator'; name: string; becauseTitles: Array<{ id: string; title: string }> }
  | { kind: 'genre'; genre: string }
  | { kind: 'overlooked'; addedDaysAgo: number; matched: string }
export interface Pick {
  mediaItemId: string
  score: number
  reason: PickReason
  /** Catalogue facts vs inferred themes. */
  truth: 'fact' | 'inferred'
  evidence: Array<{ field: string; snippet: string }>
}
export interface CuratorResult {
  consent: boolean
  basis: 'history' | 'catalog'
  picks: Pick[]
  overlooked: Pick[]
  notices: Array<'consent_off' | 'no_history_yet' | 'index_warming' | 'nothing_to_suggest'>
}

export async function getConsent(db: DrizzleDB, userId: string): Promise<boolean> {
  return (await getPreferences(db, userId) as unknown as Record<string, unknown>)[CURATOR_PREF] === true
}

export function resetProfile(db: DrizzleDB, userId: string): void {
  try { db.run(sql`DELETE FROM intel_member_profiles WHERE user_id = ${userId}`) } catch { /* table absent on an old schema */ }
}

// ---- profile ------------------------------------------------------------------------------------------------

function historyStamp(db: DrizzleDB, userId: string): unknown[] {
  const w = db.get<{ n: number; u: string | null; c: number | null }>(sql`SELECT count(*) AS n, max(updated_at) AS u, sum(completed) AS c FROM watch_states WHERE user_id = ${userId}`)
  const l = db.get<{ n: number; u: string | null }>(sql`SELECT count(*) AS n, max(added_at) AS u FROM watchlist WHERE user_id = ${userId}`)
  return [w, l]
}

/** Everything the stored profile depends on. A library-id fingerprint alone would not be enough. */
function validKey(db: DrizzleDB, scope: Scope, userId: string): string {
  return createHash('sha256').update(JSON.stringify([userId, scope.ids, historyStamp(db, userId), scopeStamp(db, scope), TAXONOMY_VERSION, 'consent', 'no-model'])).digest('hex')
}

const top = <T extends { weight: number }>(m: Map<string, number>, mk: (k: string, w: number) => T): T[] => {
  const max = Math.max(0, ...m.values())
  if (max <= 0) return []
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, TOP).map(([k, w]) => mk(k, Math.round((w / max) * 1000) / 1000))
}

function buildProfile(db: DrizzleDB, scope: Scope, userId: string, now: number): { profile: Profile; seeds: Seed[] } {
  const seeds = loadSeeds(db, userId, scope.ids as string[] | null, now)
  const features = loadFeatures(db, seeds.map((s) => s.id))
  const assertions = new Map<string, ReadAssertion[]>()
  for (const a of readAssertions(db, seeds.map((s) => s.id))) assertions.set(a.mediaItemId, [...(assertions.get(a.mediaItemId) ?? []), a])
  const th = new Map<string, number>(), ge = new Map<string, number>(), cr = new Map<string, number>()
  for (const s of seeds) {
    for (const a of assertions.get(s.id) ?? []) th.set(a.themeId, (th.get(a.themeId) ?? 0) + s.weight * a.strength)
    const f = features.get(s.id)
    if (!f) continue
    for (const g of f.genres) ge.set(g, (ge.get(g) ?? 0) + s.weight)
    for (const [p, w] of f.people) if (w >= 2) cr.set(p, (cr.get(p) ?? 0) + s.weight)
  }
  const profile: Profile = {
    seedCount: seeds.length,
    themes: top(th, (id, weight) => ({ id, weight })),
    genres: top(ge, (name, weight) => ({ name, weight })),
    creators: top(cr, (name, weight) => ({ name, weight })),
  }
  return { profile, seeds }
}

/** The member's stored profile if (and only if) they consented; rebuilt when its validity key no longer matches. */
export async function ensureProfile(db: DrizzleDB, scope: Scope, userId: string, now = Date.now()): Promise<{ profile: Profile; seeds: Seed[] } | null> {
  if (!(await getConsent(db, userId))) { resetProfile(db, userId); return null }
  await warmScope(db, scope)
  const key = validKey(db, scope, userId)
  const row = db.get<{ valid_key: string; profile_json: string }>(sql`SELECT valid_key, profile_json FROM intel_member_profiles WHERE user_id = ${userId}`)
  const seeds = loadSeeds(db, userId, scope.ids as string[] | null, now)
  if (row && row.valid_key === key) return { profile: JSON.parse(row.profile_json) as Profile, seeds }
  const built = buildProfile(db, scope, userId, now)
  db.run(sql`INSERT INTO intel_member_profiles (user_id, valid_key, profile_json, built_at) VALUES (${userId}, ${key}, ${JSON.stringify(built.profile)}, ${new Date(now).toISOString()})
    ON CONFLICT(user_id) DO UPDATE SET valid_key = excluded.valid_key, profile_json = excluded.profile_json, built_at = excluded.built_at`)
  return built
}

/** What the member may see of their own profile: weights only, with creator names in their original casing. */
export function profileSummary(db: DrizzleDB, p: Profile) {
  const label = (id: string) => THEMES_V1.find((t) => t.id === id)?.label ?? id
  const nameOf = (lower: string) => db.get<{ name: string }>(sql`SELECT name FROM media_people WHERE lower(name) = ${lower} ORDER BY name LIMIT 1`)?.name ?? lower
  return {
    themes: p.themes.slice(0, 6).map((t) => ({ id: t.id, label: label(t.id), weight: t.weight })),
    genres: p.genres.slice(0, 6),
    creators: p.creators.slice(0, 6).map((c) => ({ name: nameOf(c.name), weight: c.weight })),
    basedOnTitles: p.seedCount,
  }
}

// ---- suggestions --------------------------------------------------------------------------------------------

interface Cand { id: string; title: string; year: number | null; created_at: string }

const DAY = 86_400_000
const LAMBDA = 0.35
/** No single theme may take more than half of the list (at least 3) while other matching themes remain. */
const themeCap = (limit: number) => Math.max(3, Math.ceil(limit / 2))
const OVERLOOK_AFTER_DAYS = 60

const jaccard = (a: Set<string>, b: Set<string>) => { if (!a.size || !b.size) return 0; let i = 0; for (const x of a) if (b.has(x)) i++; return i / (a.size + b.size - i) }

function verified(doc: KnowledgeDoc | undefined, a: ReadAssertion | undefined): Array<{ field: string; snippet: string }> {
  if (!doc || !a) return []
  return a.evidence.filter((e) => verifyEvidence(doc, e)).slice(0, 2).map((e) => ({ field: e.field, snippet: e.snippet }))
}

/** Starting points that use NO viewing history: the strongest title for each of the library's main themes. */
function catalogPicks(db: DrizzleDB, scope: Scope, limit: number): Pick[] {
  const themes = listThemes(db, scope).slice(0, limit * 2)
  const used = new Set<string>()
  const out: Array<{ id: string; themeId: string; s: number }> = []
  for (const t of themes) {
    const row = db.all<{ id: string; s: number }>(sql`
      SELECT e.item AS id, e.s AS s FROM ${EFF} e JOIN media_items mi ON mi.id = e.item
      WHERE e.theme = ${t.id} AND ${scopeSql(scope)} AND mi.kind IN ('movie', 'show') ORDER BY e.s DESC, e.item ASC LIMIT 5`).find((r) => !used.has(r.id))
    if (row) { used.add(row.id); out.push({ id: row.id, themeId: t.id, s: row.s }) }
    if (out.length >= limit) break
  }
  const docs = new Map(loadDocs(db, out.map((o) => o.id)).map((d) => [d.id, d]))
  const as = new Map<string, ReadAssertion>()
  for (const a of readAssertions(db, out.map((o) => o.id))) as.set(`${a.mediaItemId}:${a.themeId}`, a)
  return out.map((o) => {
    const a = as.get(`${o.id}:${o.themeId}`)
    return { mediaItemId: o.id, score: Math.round(o.s * 1000) / 1000, reason: { kind: 'theme' as const, themeId: o.themeId, themeLabel: THEMES_V1.find((t) => t.id === o.themeId)!.label, becauseTitles: [] }, truth: 'inferred' as const, evidence: a?.provenance === 'admin' ? [] : verified(docs.get(o.id), a) }
  }).filter((p) => p.evidence.length > 0 || as.get(`${p.mediaItemId}:${(p.reason as { themeId: string }).themeId}`)?.provenance === 'admin')
}

export async function curate(db: DrizzleDB, scope: Scope, userId: string, opts: { limit?: number; now?: number } = {}): Promise<CuratorResult> {
  const limit = Math.max(1, Math.min(24, opts.limit ?? 12))
  const now = opts.now ?? Date.now()
  const consent = await getConsent(db, userId)
  const warm = await warmScope(db, scope)
  const notices: CuratorResult['notices'] = warm.remaining > 0 ? ['index_warming'] : []
  if (!consent) {
    resetProfile(db, userId)
    const picks = catalogPicks(db, scope, limit)
    return { consent: false, basis: 'catalog', picks, overlooked: [], notices: [...notices, 'consent_off', ...(picks.length ? [] : ['nothing_to_suggest' as const])] }
  }
  const built = await ensureProfile(db, scope, userId, now)
  if (!built || built.profile.seedCount === 0) {
    const picks = catalogPicks(db, scope, limit)
    return { consent: true, basis: 'catalog', picks, overlooked: [], notices: [...notices, 'no_history_yet', ...(picks.length ? [] : ['nothing_to_suggest' as const])] }
  }
  const { profile, seeds } = built
  const pT = new Map(profile.themes.map((t) => [t.id, t.weight]))
  const pG = new Map(profile.genres.map((g) => [g.name, g.weight]))
  const pC = new Map(profile.creators.map((c) => [c.name, c.weight]))

  // Candidates: unfinished films and series inside the member's libraries, not on their watchlist, and not another copy of something they saw.
  const all = db.all<Cand>(sql`
    SELECT mi.id, mi.title, mi.year, mi.created_at FROM media_items mi
    WHERE mi.kind IN ('movie', 'show') AND ${scopeSql(scope)}
      AND NOT EXISTS (SELECT 1 FROM watch_states w WHERE w.user_id = ${userId} AND w.media_item_id = mi.id AND w.completed = 1)
      AND NOT EXISTS (SELECT 1 FROM watchlist wl WHERE wl.user_id = ${userId} AND wl.media_item_id = mi.id)
    ORDER BY mi.id LIMIT 3000`)
  const finished = db.all<{ id: string }>(sql`SELECT media_item_id AS id FROM watch_states WHERE user_id = ${userId} AND completed = 1`).map((r) => r.id)
  const seen = allCopiesOf(db, [...new Set([...seeds.map((s) => s.id), ...finished])], scope.ids as string[] | null)
  const cands = all.filter((c) => !seen.has(c.id))
  if (cands.length === 0) return { consent: true, basis: 'history', picks: [], overlooked: [], notices: [...notices, 'nothing_to_suggest'] }

  const feats = loadFeatures(db, cands.map((c) => c.id))
  const asserts = new Map<string, ReadAssertion[]>()
  for (const a of readAssertions(db, [...cands.map((c) => c.id), ...seeds.map((s) => s.id)])) asserts.set(a.mediaItemId, [...(asserts.get(a.mediaItemId) ?? []), a])

  interface Scored { c: Cand; score: number; themeS: number; genreS: number; personS: number; bestTheme: string | null; bestGenre: string | null; bestPerson: string | null; set: Set<string> }
  const scored: Scored[] = []
  for (const c of cands) {
    const f: Features = feats.get(c.id) ?? { genres: new Set(), people: new Map() }
    let themeS = 0, bestTheme: string | null = null, bt = 0
    for (const a of asserts.get(c.id) ?? []) { const v = (pT.get(a.themeId) ?? 0) * a.strength; themeS += v; if (v > bt || (v === bt && bestTheme !== null && a.themeId < bestTheme)) { bt = v; bestTheme = a.themeId } }
    let genreS = 0, bestGenre: string | null = null, bg = 0
    for (const g of f.genres) { const v = pG.get(g) ?? 0; genreS += v; if (v > bg || (v === bg && bestGenre !== null && g < bestGenre)) { bg = v; bestGenre = g } }
    if (f.genres.size > 0) genreS /= Math.sqrt(f.genres.size)
    let personS = 0, bestPerson: string | null = null, bp = 0
    for (const [p] of f.people) { const v = pC.get(p) ?? 0; personS += v; if (v > bp || (v === bp && bestPerson !== null && p < bestPerson)) { bp = v; bestPerson = p } }
    const score = 1.5 * themeS + 0.5 * genreS + 0.8 * personS
    if (score <= 0) continue
    const set = new Set<string>([...(asserts.get(c.id) ?? []).map((a) => `t:${a.themeId}`), ...[...f.genres].map((g) => `g:${g}`), ...[...f.people].filter(([, w]) => w >= 2).map(([p]) => `p:${p}`)])
    scored.push({ c, score: Math.round(score * 1e6) / 1e6, themeS, genreS, personS, bestTheme, bestGenre, bestPerson, set })
  }
  scored.sort((a, b) => b.score - a.score || (b.c.year ?? 0) - (a.c.year ?? 0) || a.c.id.localeCompare(b.c.id))
  if (scored.length === 0) return { consent: true, basis: 'history', picks: [], overlooked: [], notices: [...notices, 'nothing_to_suggest'] }

  // Diversity: greedy selection that discounts titles resembling ones already chosen, and caps one theme's share.
  const pool = scored.slice(0, 60)
  const chosen: Scored[] = []
  const perTheme = new Map<string, number>()
  while (chosen.length < limit && pool.length) {
    let bi = -1, bv = -Infinity
    for (let i = 0; i < pool.length; i++) {
      const p = pool[i]
      if (p.bestTheme && (perTheme.get(p.bestTheme) ?? 0) >= themeCap(limit) && pool.some((q) => !q.bestTheme || (perTheme.get(q.bestTheme) ?? 0) < themeCap(limit))) continue
      const sim = chosen.reduce((m, q) => Math.max(m, jaccard(p.set, q.set)), 0)
      const v = p.score - LAMBDA * sim * (chosen.length ? scored[0].score : 0)
      if (v > bv + 1e-12) { bv = v; bi = i }
    }
    if (bi < 0) break
    const [p] = pool.splice(bi, 1)
    chosen.push(p)
    if (p.bestTheme) perTheme.set(p.bestTheme, (perTheme.get(p.bestTheme) ?? 0) + 1)
  }
  // Overlooked: a good match that has sat in the library a long time without being started by this member.
  const chosenIds = new Set(chosen.map((p) => p.c.id))
  const over = scored.filter((p) => !chosenIds.has(p.c.id) && (now - Date.parse(p.c.created_at)) / DAY >= OVERLOOK_AFTER_DAYS && (p.bestTheme || p.bestPerson))
    .sort((a, b) => Date.parse(a.c.created_at) - Date.parse(b.c.created_at) || b.score - a.score || a.c.id.localeCompare(b.c.id)).slice(0, 6)

  const need = [...chosen, ...over]
  const docs = new Map(loadDocs(db, need.map((p) => p.c.id)).map((d) => [d.id, d]))
  const seedHas = (seedId: string, theme: string) => (asserts.get(seedId) ?? []).some((a) => a.themeId === theme)
  const seedTitles = (pred: (s: Seed) => boolean) => seeds.filter(pred).sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id)).slice(0, 2).map((s) => ({ id: s.id, title: s.title }))
  const sfeat = loadFeatures(db, seeds.map((s) => s.id))

  const explain = (p: Scored): Pick => {
    const a = p.bestTheme ? (asserts.get(p.c.id) ?? []).find((x) => x.themeId === p.bestTheme) : undefined
    const ev = a && a.provenance !== 'admin' ? verified(docs.get(p.c.id), a) : []
    const themeUsable = !!a && (a.provenance === 'admin' || ev.length > 0)
    let reason: PickReason; let truth: Pick['truth']; let evidence: Pick['evidence'] = []
    const themeShare = themeUsable ? p.themeS : 0
    if (themeUsable && themeShare >= p.personS && themeShare >= 0.5 * p.genreS) {
      reason = { kind: 'theme', themeId: p.bestTheme!, themeLabel: THEMES_V1.find((t) => t.id === p.bestTheme)!.label, becauseTitles: seedTitles((s) => seedHas(s.id, p.bestTheme!)) }; truth = 'inferred'; evidence = ev
    } else if (p.bestPerson && p.personS > 0) {
      const nm = db.get<{ name: string }>(sql`SELECT name FROM media_people WHERE media_item_id = ${p.c.id} AND lower(name) = ${p.bestPerson} LIMIT 1`)?.name ?? p.bestPerson
      reason = { kind: 'creator', name: nm, becauseTitles: seedTitles((s) => !!sfeat.get(s.id)?.people.has(p.bestPerson!)) }; truth = 'fact'
    } else {
      reason = { kind: 'genre', genre: db.get<{ genre: string }>(sql`SELECT genre FROM media_genres WHERE media_item_id = ${p.c.id} AND lower(genre) = ${p.bestGenre ?? ''} LIMIT 1`)?.genre ?? p.bestGenre ?? 'your usual genres' }; truth = 'fact'
    }
    return { mediaItemId: p.c.id, score: p.score, reason, truth, evidence }
  }
  const overPick = (p: Scored): Pick => {
    const base = explain(p)
    const matched = base.reason.kind === 'theme' ? base.reason.themeLabel : base.reason.kind === 'creator' ? base.reason.name : base.reason.kind === 'genre' ? base.reason.genre : ''
    return { ...base, reason: { kind: 'overlooked', addedDaysAgo: Math.floor((now - Date.parse(p.c.created_at)) / DAY), matched } }
  }
  return { consent: true, basis: 'history', picks: chosen.map(explain), overlooked: over.map(overPick), notices }
}

// ---- viewing programmes ---------------------------------------------------------------------------------------

export interface Programme {
  themeId: string
  themeLabel: string
  basis: 'history' | 'catalog'
  totalMinutes: number
  items: Array<{ mediaItemId: string; minutes: number; evidence: Array<{ field: string; snippet: string }> }>
  notices: Array<'not_enough_titles' | 'index_warming'>
}

/** A short themed evening: a few unfinished films on one theme, within a time budget, varied by genre, shortest first. */
export async function programme(db: DrizzleDB, scope: Scope, userId: string, opts: { themeId?: string; minutes?: number; count?: number }): Promise<Programme | null> {
  const budget = Math.max(60, Math.min(720, Math.floor(opts.minutes ?? 300)))
  const count = Math.max(2, Math.min(5, Math.floor(opts.count ?? 4)))
  const consent = await getConsent(db, userId)
  const warm = await warmScope(db, scope)
  let themeId = opts.themeId
  if (themeId && !THEMES_V1.some((t) => t.id === themeId)) return null
  if (!themeId) {
    const prof = consent ? (await ensureProfile(db, scope, userId))?.profile : null
    const themes = listThemes(db, scope)
    themeId = prof?.themes.find((t) => themes.some((x) => x.id === t.id))?.id ?? themes[0]?.id
  }
  if (!themeId) return { themeId: '', themeLabel: '', basis: 'catalog', totalMinutes: 0, items: [], notices: ['not_enough_titles'] }
  const label = THEMES_V1.find((t) => t.id === themeId)!.label
  const hist = consent ? sql`AND NOT EXISTS (SELECT 1 FROM watch_states w WHERE w.user_id = ${userId} AND w.media_item_id = mi.id AND w.completed = 1)` : sql``
  const rows = db.all<{ id: string; s: number; secs: number }>(sql`
    SELECT mi.id AS id, e.s AS s, mi.runtime_seconds AS secs FROM ${EFF} e JOIN media_items mi ON mi.id = e.item
    WHERE e.theme = ${themeId} AND mi.kind = 'movie' AND mi.runtime_seconds >= 1800 AND ${scopeSql(scope)} ${hist}
    ORDER BY e.s DESC, mi.id ASC LIMIT 40`)
  const genres = new Map<string, string[]>()
  for (const g of rows.length ? db.all<{ id: string; genre: string }>(sql`SELECT media_item_id AS id, lower(genre) AS genre FROM media_genres WHERE media_item_id IN (${inList(rows.map((r) => r.id))})`) : []) genres.set(g.id, [...(genres.get(g.id) ?? []), g.genre])
  const picked: typeof rows = []
  const gCount = new Map<string, number>()
  let total = 0
  for (const r of rows) {
    if (picked.length >= count) break
    const min = Math.round(r.secs / 60)
    if (total + min > budget) continue
    const gs = genres.get(r.id) ?? []
    if (gs.some((g) => (gCount.get(g) ?? 0) >= 2)) continue
    picked.push(r); total += min
    for (const g of gs) gCount.set(g, (gCount.get(g) ?? 0) + 1)
  }
  picked.sort((a, b) => a.secs - b.secs || a.id.localeCompare(b.id))
  const docs = new Map(loadDocs(db, picked.map((p) => p.id)).map((d) => [d.id, d]))
  const as = new Map(readAssertions(db, picked.map((p) => p.id)).filter((a) => a.themeId === themeId).map((a) => [a.mediaItemId, a]))
  const items = picked.map((p) => ({ mediaItemId: p.id, minutes: Math.round(p.secs / 60), evidence: as.get(p.id)?.provenance === 'admin' ? [] : verified(docs.get(p.id), as.get(p.id)) }))
    .filter((i) => i.evidence.length > 0 || as.get(i.mediaItemId)?.provenance === 'admin')
  const notices: Programme['notices'] = []
  if (warm.remaining > 0) notices.push('index_warming')
  if (items.length < 2) notices.push('not_enough_titles')
  return { themeId, themeLabel: label, basis: consent ? 'history' : 'catalog', totalMinutes: items.reduce((a, i) => a + i.minutes, 0), items, notices }
}
