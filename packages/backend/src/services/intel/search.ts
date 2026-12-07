import type { SQL } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { strongLexicalSearch } from './lexical'
import { scopedNearest } from './embeddingStore'
import { getIntelRuntime } from './runtime'
import type { Scope } from './scope'
import { ProviderError } from './providers/types'

/**
 * Intelligence retrieval for /search. Modes:
 *   lexical  – shipped behaviour (B0), handled by library/search.ts
 *   strong   – scope-local strong lexical (B1); needs no model
 *   semantic – scoped exact vector search only
 *   hybrid   – weighted reciprocal-rank fusion of strong lexical and semantic
 * Semantic and hybrid degrade to `strong` (never to an error) when the provider is off, busy, slow or failing.
 */
export type SearchMode = 'lexical' | 'strong' | 'hybrid' | 'semantic'
export const SEARCH_MODES: readonly SearchMode[] = ['lexical', 'strong', 'hybrid', 'semantic']

export interface Why {
  by: Array<'text' | 'meaning'>
  terms?: string[]
  fields?: string[]
  similarity?: number
}

export interface IntelCandidates {
  ranked: Array<{ mediaItemId: string; score: number }>
  why: Map<string, Why>
  used: string[]
  degraded: null | 'semantic_unavailable' | 'semantic_busy' | 'semantic_loading' | 'semantic_failed'
}

export interface IntelSearchContext {
  scope: Scope
  /** Filters other than kind; applied before any candidate cap. */
  filters: SQL[]
  limit: number
  signal?: AbortSignal
}

const RRF_K = 60

export function fuseWeighted(lists: Array<{ weight: number; hits: Array<{ mediaItemId: string }> }>): Array<{ mediaItemId: string; score: number }> {
  const scores = new Map<string, number>()
  for (const { weight, hits } of lists) hits.forEach((h, i) => scores.set(h.mediaItemId, (scores.get(h.mediaItemId) ?? 0) + weight / (RRF_K + i + 1)))
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([mediaItemId, score]) => ({ mediaItemId, score }))
}

export async function intelCandidates(db: DrizzleDB, query: string, mode: Exclude<SearchMode, 'lexical'>, ctx: IntelSearchContext): Promise<IntelCandidates> {
  const rt = getIntelRuntime(db)
  const why = new Map<string, Why>()
  const used: string[] = []
  let degraded: IntelCandidates['degraded'] = null

  const wantLexical = mode !== 'semantic'
  const lex = wantLexical ? strongLexicalSearch(db, query, { scope: ctx.scope, filters: ctx.filters, limit: ctx.limit }) : []
  if (wantLexical) {
    used.push('lexical-strong')
    for (const h of lex) why.set(h.mediaItemId, { by: ['text'], terms: h.terms, fields: h.fields })
  }

  let sem: Array<{ mediaItemId: string; score: number }> = []
  if (mode === 'hybrid' || mode === 'semantic') {
    const p = rt.provider
    if (!rt.semanticAvailable || !p) degraded = 'semantic_unavailable'
    else {
      try {
        const q = await rt.embedQuery(query, ctx.signal)
        sem = await scopedNearest(db, q, p.modelKey, { scope: ctx.scope, filters: ctx.filters, k: ctx.limit, signal: ctx.signal })
        used.push('semantic')
        for (const h of sem) {
          const w = why.get(h.mediaItemId)
          if (w) { if (!w.by.includes('meaning')) w.by.push('meaning'); w.similarity = round(h.score) }
          else why.set(h.mediaItemId, { by: ['meaning'], similarity: round(h.score) })
        }
      } catch (e) {
        degraded = e instanceof ProviderError && e.code === 'busy' ? 'semantic_busy' : e instanceof ProviderError && e.code === 'loading' ? 'semantic_loading' : 'semantic_failed'
      }
    }
  }

  let ranked: Array<{ mediaItemId: string; score: number }>
  if (mode === 'semantic' && degraded) {
    // No semantic leg: fall back to strong lexical so the member still gets an answer.
    const fallback = strongLexicalSearch(db, query, { scope: ctx.scope, filters: ctx.filters, limit: ctx.limit })
    used.push('lexical-strong')
    for (const h of fallback) why.set(h.mediaItemId, { by: ['text'], terms: h.terms, fields: h.fields })
    ranked = fallback.map((h) => ({ mediaItemId: h.mediaItemId, score: h.score }))
  } else if (mode === 'semantic') {
    ranked = sem
  } else if (sem.length === 0) {
    ranked = lex.map((h) => ({ mediaItemId: h.mediaItemId, score: h.score }))
  } else {
    // A query that IS a title stays on top: meaning never outranks an exact title match.
    const fused = fuseWeighted([{ weight: 1, hits: lex }, { weight: rt.settings.semanticWeight, hits: sem }])
    const exact = new Set(lex.filter((h) => h.exact).map((h) => h.mediaItemId))
    ranked = exact.size ? [...fused.filter((h) => exact.has(h.mediaItemId)), ...fused.filter((h) => !exact.has(h.mediaItemId))] : fused
  }
  return { ranked, why, used, degraded }
}

const round = (n: number): number => Math.round(n * 1000) / 1000
