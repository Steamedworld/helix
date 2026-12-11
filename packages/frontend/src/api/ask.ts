import { apiFetch } from './client'
import type { ItemCard } from './library'

export interface WhyLine { kind: string; text: string; truth: 'fact' | 'inferred'; evidence?: Array<{ field: string; snippet: string }> }
export interface AskMatch { mediaItemId: string; score: number; why: WhyLine[] }
export interface AskAnswer {
  conversationId: string
  turn: number
  mode: 'basic' | 'assisted'
  summary: string
  understood: Array<{ kind: string; label: string }>
  unsupported: Array<'mood' | 'country' | 'language' | 'cinematic_tradition' | 'narrative_structure' | 'awards' | 'exclusion' | 'genre_gaps'>
  matches: AskMatch[]
  total: number
  relaxations: Array<{ drop: string; total: number }>
  notices: Array<'similar_not_found' | 'personal_needs_consent' | 'nothing_to_look_for' | 'index_warming' | 'runtime_known_only'>
  items: ItemCard[]
}

export const askHelix = (query: string, conversationId?: string) => apiFetch<AskAnswer>('/api/v1/discover/ask', { method: 'POST', body: JSON.stringify({ query, ...(conversationId ? { conversationId } : {}) }) })
export const endAsk = (id: string) => apiFetch<{ ended: boolean }>(`/api/v1/discover/ask/${encodeURIComponent(id)}`, { method: 'DELETE' })
