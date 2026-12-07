import { sql, type SQL } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { loadDocs, type KnowledgeDoc } from './knowledgeDoc'
import { THEMES_V1, TAXONOMY_VERSION, type ThemeDef } from './taxonomy'
import { inList, intelKindsSql, scopeSql, type Scope } from './scope'

/**
 * Deterministic, evidence-backed theme classifier. For one item it reads ONLY that item's own stored metadata
 * (title, original title, genres, overview), so an assertion can never depend on, or reveal, any other item.
 * An assertion is INFERRED: evidence says "this wording is present", never "this theme is certainly right".
 * Evidence snippets are verbatim windows of the stored text and are re-verified against the CURRENT metadata
 * before they are ever shown (verifyEvidence); stale or edited-away evidence invalidates the assertion.
 */

export type EvidenceField = 'title' | 'originalTitle' | 'genres' | 'overview'
export interface Evidence { field: EvidenceField; term: string; snippet: string }
export interface Assertion { themeId: string; strength: number; evidence: Evidence[] }

const FIELD_WEIGHT: Record<EvidenceField, number> = { title: 0.6, originalTitle: 0.5, overview: 0.4, genres: 0.3 }
/** One distinct term in the description is enough to assert (strength 0.40, shown as WEAK evidence); title terms and multiple terms are stronger. A strict 0.45 point is reported by bench/themes.ts. */
export const ASSERT_THRESHOLD = 0.4
const MAX_EVIDENCE = 3
const WINDOW = 50

/** Fold case and diacritics per character, keeping a map back to the original index so snippets stay verbatim. */
export function fold(text: string): { folded: string; map: number[] } {
  let folded = ''
  const map: number[] = []
  let i = 0
  for (const ch of text) {
    const f = ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’`]/g, "'")
    for (let k = 0; k < f.length; k++) map.push(i)
    folded += f
    i += ch.length
  }
  return { folded, map }
}

function foldTerm(t: string): string {
  return fold(t.trim()).folded
}

interface Compiled { re: RegExp }
const compiledByTheme = new Map<string, Compiled[]>()

function compileTheme(theme: ThemeDef): Compiled[] {
  const cached = compiledByTheme.get(theme.id)
  if (cached) return cached
  const out: Compiled[] = []
  const seen = new Set<string>()
  for (const lang of ['en', 'es', 'fr', 'de'] as const) {
    for (const raw of theme.lexicon[lang]) {
      const term = foldTerm(raw)
      if (!term || seen.has(term)) continue
      seen.add(term)
      // `*` = any word-continuation letters; trailing `?` makes the preceding letter optional (clues?).
      const body = term
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '\\p{L}*')
        .replace(/\s+/g, '\\s+')
      out.push({ re: new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'u') })
    }
  }
  compiledByTheme.set(theme.id, out)
  return out
}

/** Theme words found in free text (a member's question): whole-word, folded, deterministic. Returns the spans so callers can strip them. */
export function matchThemeTerms(foldedText: string, themes: ThemeDef[] = THEMES_V1): Array<{ themeId: string; start: number; end: number }> {
  const out: Array<{ themeId: string; start: number; end: number }> = []
  for (const theme of themes) {
    for (const c of compileTheme(theme)) {
      const g = new RegExp(c.re.source, 'gu')
      let m: RegExpExecArray | null
      while ((m = g.exec(foldedText)) && out.length < 200) { out.push({ themeId: theme.id, start: m.index, end: m.index + m[0].length }); if (m[0].length === 0) g.lastIndex++ }
    }
  }
  return out.sort((a, b) => a.start - b.start || b.end - a.end || a.themeId.localeCompare(b.themeId))
}

function fieldTexts(d: KnowledgeDoc): Array<[EvidenceField, string]> {
  return [
    ['title', d.title],
    ['originalTitle', d.originalTitle && d.originalTitle !== d.title ? d.originalTitle : ''],
    ['genres', d.genres.join(', ')],
    ['overview', d.overview],
  ]
}

export function classifyDoc(d: KnowledgeDoc, themes: ThemeDef[] = THEMES_V1, threshold: number = ASSERT_THRESHOLD): Assertion[] {
  const texts = fieldTexts(d).filter(([, t]) => t).map(([f, t]) => ({ f, t, ...fold(t) }))
  const out: Assertion[] = []
  for (const theme of themes) {
    const matched = new Map<string, Evidence & { w: number }>()
    const compiled = compileTheme(theme)
    for (const { f, t, folded, map } of texts) {
      for (const c of compiled) {
        const m = c.re.exec(folded)
        if (!m) continue
        const key = m[0]
        if (matched.has(key)) continue
        const s = map[m.index]
        const e = map[Math.min(m.index + m[0].length - 1, map.length - 1)] + 1
        const from = Math.max(0, s - WINDOW)
        const to = Math.min(t.length, e + WINDOW)
        matched.set(key, { field: f, term: t.slice(s, e), snippet: t.slice(from, to), w: FIELD_WEIGHT[f] })
      }
    }
    if (matched.size === 0) continue
    const ev = [...matched.values()].sort((a, b) => b.w - a.w || a.term.localeCompare(b.term))
    const strength = Math.min(1, ev.reduce((a, x) => a + x.w, 0))
    if (strength < threshold) continue
    out.push({ themeId: theme.id, strength: Math.round(strength * 100) / 100, evidence: ev.slice(0, MAX_EVIDENCE).map(({ w: _w, ...rest }) => rest) })
  }
  return out.sort((a, b) => b.strength - a.strength || a.themeId.localeCompare(b.themeId))
}

/** True only if the snippet is still present, verbatim, in the item's CURRENT stored text for that field. */
export function verifyEvidence(d: KnowledgeDoc, e: Evidence): boolean {
  const hit = fieldTexts(d).find(([f]) => f === e.field)
  return !!hit && hit[1].includes(e.snippet) && hit[1].includes(e.term)
}

// ---- persistence --------------------------------------------------------------------------------------------

interface StoredRow { media_item_id: string; theme_id: string; strength: number; evidence_json: string; doc_hash: string }

/**
 * Bring assertions up to date for the given items (stale = no rows for the doc hash/taxonomy version).
 * Admin reviews are applied at READ time (see readAssertions), so a rebuild can never resurrect a rejected assertion.
 */
export function ensureAssertions(db: DrizzleDB, ids: string[]): { rebuilt: number } {
  let rebuilt = 0
  const now = new Date().toISOString()
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200)
    const docs = loadDocs(db, chunk)
    const marks = db.all<{ media_item_id: string; doc_hash: string; taxonomy_version: number }>(sql`
      SELECT media_item_id, doc_hash, taxonomy_version FROM intel_classified WHERE media_item_id IN (${inList(chunk)})`)
    const fresh = new Set(marks.filter((m) => m.taxonomy_version === TAXONOMY_VERSION).map((m) => `${m.media_item_id}:${m.doc_hash}`))
    for (const d of docs) {
      if (fresh.has(`${d.id}:${d.hash}`)) continue
      const assertions = classifyDoc(d)
      // One transaction per item: the rows and the freshness marker land together or not at all, so a failure part-way
      // can never leave a marker that vouches for rows that were not written (the item just stays stale and is retried).
      db.transaction((tx) => {
        tx.run(sql`DELETE FROM intel_theme_assertions WHERE media_item_id = ${d.id}`)
        for (const a of assertions) {
          tx.run(sql`INSERT INTO intel_theme_assertions (media_item_id, theme_id, taxonomy_version, doc_hash, strength, evidence_json, built_at)
            VALUES (${d.id}, ${a.themeId}, ${TAXONOMY_VERSION}, ${d.hash}, ${a.strength}, ${JSON.stringify(a.evidence)}, ${now})`)
        }
        tx.run(sql`INSERT INTO intel_classified (media_item_id, taxonomy_version, doc_hash, built_at) VALUES (${d.id}, ${TAXONOMY_VERSION}, ${d.hash}, ${now})
          ON CONFLICT(media_item_id) DO UPDATE SET taxonomy_version = excluded.taxonomy_version, doc_hash = excluded.doc_hash, built_at = excluded.built_at`)
      })
      rebuilt++
    }
  }
  return { rebuilt }
}

/**
 * Items inside `scope` whose classification is missing or stale, at most `limit` (deterministic id order).
 * Staleness against the CURRENT metadata needs the live doc hash, so this compares hashes of the scope's own items only.
 * Scope is applied in SQL before the limit.
 */
export function staleItemsInScope(db: DrizzleDB, scope: Scope, limit: number): { ids: string[]; total: number } {
  const from = sql`FROM media_items mi
    LEFT JOIN intel_classified c ON c.media_item_id = mi.id AND c.taxonomy_version = ${TAXONOMY_VERSION}
    WHERE ${scopeSql(scope)} AND ${intelKindsSql} AND c.media_item_id IS NULL`
  const total = db.get<{ n: number }>(sql`SELECT count(*) AS n ${from}`)?.n ?? 0
  const ids = db.all<{ id: string }>(sql`SELECT mi.id AS id ${from} ORDER BY mi.id LIMIT ${Math.max(0, limit)}`).map((r) => r.id)
  return { ids, total }
}

/**
 * A classifier-derived assertion row may be SERVED only while the item's freshness marker vouches for it: same document
 * hash and the current taxonomy version. A catalogue edit deletes the marker at once (reindex listener below), so an
 * edited item stops matching immediately, rather than when a bounded warm-up eventually reaches it. Administrator
 * acceptances are decisions, not derivations, and do not depend on this. Table alias must be `a`.
 */
export const FRESH_ASSERTION: SQL = sql`EXISTS (SELECT 1 FROM intel_classified fc WHERE fc.media_item_id = a.media_item_id AND fc.doc_hash = a.doc_hash AND fc.taxonomy_version = ${TAXONOMY_VERSION} AND a.taxonomy_version = ${TAXONOMY_VERSION})`

export interface ReadAssertion { mediaItemId: string; themeId: string; strength: number; evidence: Evidence[]; provenance: 'inferred' | 'admin' }

/** Effective assertions for items: classifier rows minus admin rejections, plus admin acceptances. */
export function readAssertions(db: DrizzleDB, ids: string[]): ReadAssertion[] {
  if (ids.length === 0) return []
  const out: ReadAssertion[] = []
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400)
    const rows = db.all<StoredRow>(sql`
      SELECT a.media_item_id, a.theme_id, a.strength, a.evidence_json, a.doc_hash FROM intel_theme_assertions a
      WHERE a.media_item_id IN (${inList(chunk)}) AND ${FRESH_ASSERTION}
        AND NOT EXISTS (SELECT 1 FROM intel_theme_reviews r WHERE r.media_item_id = a.media_item_id AND r.theme_id = a.theme_id AND r.decision = 'rejected')
      ORDER BY a.media_item_id, a.theme_id`)
    const accepted = new Set<string>()
    const acc = db.all<{ media_item_id: string; theme_id: string }>(sql`
      SELECT media_item_id, theme_id FROM intel_theme_reviews WHERE decision = 'accepted' AND media_item_id IN (${inList(chunk)})`)
    for (const a of acc) accepted.add(`${a.media_item_id}:${a.theme_id}`)
    const have = new Set<string>()
    for (const r of rows) {
      const key = `${r.media_item_id}:${r.theme_id}`
      have.add(key)
      out.push({ mediaItemId: r.media_item_id, themeId: r.theme_id, strength: r.strength, evidence: JSON.parse(r.evidence_json) as Evidence[], provenance: accepted.has(key) ? 'admin' : 'inferred' })
    }
    for (const a of acc) if (!have.has(`${a.media_item_id}:${a.theme_id}`)) {
      out.push({ mediaItemId: a.media_item_id, themeId: a.theme_id, strength: 1, evidence: [], provenance: 'admin' })
    }
  }
  return out
}

import { registerReindexListener } from '../library/searchIndex'

// A catalog edit or rebuild invalidates the classification marker; the next read re-derives it. Never throws.
registerReindexListener((db, ids) => {
  try {
    if (ids === null) db.run(sql`DELETE FROM intel_classified`)
    else for (let i = 0; i < ids.length; i += 400) db.run(sql`DELETE FROM intel_classified WHERE media_item_id IN (${inList(ids.slice(i, i + 400))})`)
  } catch { /* table absent on an old schema */ }
})
