import { sql, type SQL } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { EFF } from './constellation'
import { inList, scopeSql, type Scope } from './scope'
import { TAXONOMY_VERSION, THEMES_V1 } from './taxonomy'

/**
 * Intelligent collections: a bounded, validated rule structure over the theme taxonomy plus a few catalogue filters,
 * evaluated per viewer inside their own libraries. Rules are data, never code: a model-written or free-form rule can
 * not become a query, because the only way in is validateIntelligentRules and every field is closed-vocabulary.
 */
export class IntelligentRuleError extends Error {}

export interface IntelligentRules {
  themes: string[]
  match?: 'any' | 'all'
  excludeThemes?: string[]
  genres?: string[]
  yearFrom?: number
  yearTo?: number
  unwatched?: boolean
  minStrength?: number
  sort?: 'strength' | 'added' | 'year' | 'title'
  limit?: number
}

const THEME_IDS = new Set(THEMES_V1.map((t) => t.id))
export const MAX_INTELLIGENT_LIMIT = 200
const ALLOWED = ['themes', 'match', 'excludeThemes', 'genres', 'yearFrom', 'yearTo', 'unwatched', 'minStrength', 'sort', 'limit']

export function validateIntelligentRules(raw: unknown): IntelligentRules {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new IntelligentRuleError('rules must be an object')
  const r = raw as Record<string, unknown>
  for (const k of Object.keys(r)) if (!ALLOWED.includes(k)) throw new IntelligentRuleError(`Unknown rule: ${k}`)
  const themeList = (k: string, min: number): string[] => {
    const v = r[k]
    if (v === undefined) { if (min > 0) throw new IntelligentRuleError(`${k} is required`); return [] }
    if (!Array.isArray(v) || v.length < min || v.length > 5 || v.some((x) => typeof x !== 'string' || !THEME_IDS.has(x))) throw new IntelligentRuleError(`${k} must list 1 to 5 known theme ids`)
    return [...new Set(v as string[])]
  }
  const out: IntelligentRules = { themes: themeList('themes', 1) }
  const ex = themeList('excludeThemes', 0)
  if (ex.length) out.excludeThemes = ex
  if (out.excludeThemes?.some((t) => out.themes.includes(t))) throw new IntelligentRuleError('A theme cannot be both included and excluded')
  if (r.match !== undefined) { if (r.match !== 'any' && r.match !== 'all') throw new IntelligentRuleError('match must be any or all'); out.match = r.match }
  if (r.genres !== undefined) {
    if (!Array.isArray(r.genres) || r.genres.length > 10 || r.genres.some((x) => typeof x !== 'string' || !x.trim() || x.length > 64)) throw new IntelligentRuleError('Invalid genres')
    out.genres = (r.genres as string[]).map((g) => g.trim())
  }
  for (const k of ['yearFrom', 'yearTo'] as const) {
    if (r[k] !== undefined) { if (!Number.isInteger(r[k]) || (r[k] as number) < 1870 || (r[k] as number) > 2200) throw new IntelligentRuleError(`Invalid ${k}`); out[k] = r[k] as number }
  }
  if (r.unwatched !== undefined) { if (typeof r.unwatched !== 'boolean') throw new IntelligentRuleError('Invalid unwatched'); out.unwatched = r.unwatched }
  if (r.minStrength !== undefined) {
    if (typeof r.minStrength !== 'number' || !(r.minStrength >= 0.4 && r.minStrength <= 1)) throw new IntelligentRuleError('minStrength must be between 0.4 and 1')
    out.minStrength = r.minStrength
  }
  if (r.sort !== undefined) { if (!['strength', 'added', 'year', 'title'].includes(r.sort as string)) throw new IntelligentRuleError('Invalid sort'); out.sort = r.sort as IntelligentRules['sort'] }
  if (r.limit !== undefined) {
    if (!Number.isInteger(r.limit) || (r.limit as number) < 1 || (r.limit as number) > MAX_INTELLIGENT_LIMIT) throw new IntelligentRuleError('Invalid limit')
    out.limit = r.limit as number
  }
  return out
}

/** Titles matching the rules inside `scope` (scope applies before ordering and the limit). Call warmScope first. */
export function evaluateIntelligent(db: DrizzleDB, scope: Scope, userId: string, rules: IntelligentRules, limit: number, offset: number): { ids: string[]; total: number } {
  const cap = rules.limit ?? MAX_INTELLIGENT_LIMIT
  const minS = rules.minStrength ?? 0.4
  const need = rules.match === 'all' ? rules.themes.length : 1
  const where: SQL[] = [scopeSql(scope), sql`mi.kind IN ('movie', 'show')`]
  if (rules.excludeThemes?.length) where.push(sql`NOT EXISTS (SELECT 1 FROM ${EFF} x WHERE x.item = mi.id AND x.theme IN (${inList(rules.excludeThemes)}))`)
  // A title not yet classified under the current taxonomy cannot be shown to be free of an excluded theme, so it is left out.
  if (rules.excludeThemes?.length) where.push(sql`EXISTS (SELECT 1 FROM intel_classified c WHERE c.media_item_id = mi.id AND c.taxonomy_version = ${TAXONOMY_VERSION})`)
  if (rules.genres?.length) where.push(sql`EXISTS (SELECT 1 FROM media_genres g WHERE g.media_item_id = mi.id AND lower(g.genre) IN (${inList(rules.genres.map((g) => g.toLowerCase()))}))`)
  if (rules.yearFrom !== undefined) where.push(sql`mi.year >= ${rules.yearFrom}`)
  if (rules.yearTo !== undefined) where.push(sql`mi.year <= ${rules.yearTo}`)
  if (rules.unwatched) where.push(sql`NOT EXISTS (SELECT 1 FROM watch_states w WHERE w.user_id = ${userId} AND w.media_item_id = mi.id AND w.completed = 1)`)
  const order = rules.sort === 'added' ? sql`mi.created_at DESC` : rules.sort === 'year' ? sql`mi.year DESC` : rules.sort === 'title' ? sql`lower(mi.title) ASC` : sql`m.ss DESC`
  const rows = db.all<{ id: string }>(sql`
    SELECT mi.id AS id FROM media_items mi
    JOIN (SELECT item, count(DISTINCT theme) AS n, sum(s) AS ss FROM ${EFF} WHERE theme IN (${inList(rules.themes)}) AND s >= ${minS} GROUP BY item) m ON m.item = mi.id
    WHERE m.n >= ${need} AND ${sql.join(where, sql` AND `)}
    ORDER BY ${order}, mi.id ASC LIMIT ${cap}`)
  return { ids: rows.slice(offset, offset + limit).map((r) => r.id), total: rows.length }
}
