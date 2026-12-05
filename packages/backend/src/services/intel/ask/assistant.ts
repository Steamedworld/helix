import { THEMES_V1 } from '../taxonomy'
import type { Plan } from './planner'

/**
 * Optional local-model assist. A model may only PROPOSE a refinement of the structured plan; the proposal is validated
 * against a closed vocabulary and can only add known theme ids, genres that exist in the member's scope, bounded numbers
 * and flags. It can never add creators, titles, SQL, endpoints, actions or free text. Anything else is dropped.
 * No model is shipped or downloaded; with no assistant registered Ask Helix runs in honest basic mode.
 */
export interface PlanAssistant {
  refine(input: { query: string; plan: Plan; themeIds: string[]; genres: string[] }, signal: AbortSignal): Promise<unknown>
}

let assistant: PlanAssistant | null = null
export const setPlanAssistant = (a: PlanAssistant | null): void => { assistant = a }
export const getPlanAssistant = (): PlanAssistant | null => assistant

const THEME_IDS = new Set(THEMES_V1.map((t) => t.id))
const int = (v: unknown, lo: number, hi: number): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : undefined)

/** Apply only what validates. Returns the plan and how many proposed fields were rejected. */
export function applyProposal(plan: Plan, raw: unknown, allowedGenres: Set<string>): { plan: Plan; rejected: number } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { plan, rejected: raw === undefined || raw === null ? 0 : 1 }
  const p = raw as Record<string, unknown>
  const out: Plan = { ...plan, themes: [...plan.themes], genres: [...plan.genres] }
  let rejected = 0
  const known = new Set(['themes', 'genres', 'yearFrom', 'yearTo', 'maxMinutes', 'unwatched'])
  for (const k of Object.keys(p)) if (!known.has(k)) rejected++
  if (p.themes !== undefined) {
    if (Array.isArray(p.themes)) for (const t of p.themes.slice(0, 6)) { if (typeof t === 'string' && THEME_IDS.has(t) && !plan.excludeThemes.includes(t)) { if (!out.themes.includes(t)) out.themes.push(t) } else rejected++ }
    else rejected++
  }
  if (p.genres !== undefined) {
    if (Array.isArray(p.genres)) for (const g of p.genres.slice(0, 4)) { if (typeof g === 'string' && allowedGenres.has(g) && !plan.excludeGenres.includes(g)) { if (!out.genres.includes(g)) out.genres.push(g) } else rejected++ }
    else rejected++
  }
  for (const [k, lo, hi] of [['yearFrom', 1880, 2100], ['yearTo', 1880, 2100], ['maxMinutes', 1, 1000]] as const) {
    if (p[k] === undefined) continue
    const v = int(p[k], lo, hi)
    if (v === undefined) rejected++; else if (out[k] === undefined) out[k] = v
  }
  if (p.unwatched !== undefined) { if (typeof p.unwatched === 'boolean') out.unwatched = out.unwatched || p.unwatched; else rejected++ }
  return { plan: out, rejected }
}
