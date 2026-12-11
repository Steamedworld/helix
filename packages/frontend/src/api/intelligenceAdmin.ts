import { apiFetch } from './client'

export type Held = 'ok' | 'playback' | 'memory' | 'load' | 'outside_window' | 'pressure'
export interface IntelStatus {
  enabled: boolean; configured: boolean; configError: string | null
  provider: null | { profile: string; modelKey: string; dims: number; locality: string }
  breaker: { open: boolean; failures: number; retryInMs: number }
  coverage: { items: number; docs: number; embedded: number; stale: number }
  indexing: { running: boolean; pausedForPlayback: boolean; held: Held; dirty: number; lastError: string | null; lastRunAt: string | null }
  governor: { profile: string; indexingWindow: boolean; decision: Held }
  candidate: null | { profile: string; modelKey: string; embedded: number; total: number; ready: boolean }
  previous: null | { modelKey: string; embedded: number; rollbackPossible: boolean }
  curator: { profiles: number }
  profiles: Array<{ id: string; label: string; dims: number; multilingual: boolean }>
}
export interface Governor { profile: 'low' | 'balanced' | 'high'; indexingWindow: { startMin: number; endMin: number; utcOffsetMin: number } | null; pauseWhenBusy: boolean }
export interface IntelSettings { enabled: boolean; embedding: unknown; semanticWeight: number; governor: Governor; candidate: unknown; previous: unknown }
export interface HardwareProfile { id: string; label: string; batch: number; pauseMs: number; maxLoadPerCore: number; basis: string }
export interface ReviewRow { mediaItemId: string; title: string; themeId: string; strength: number; decision: 'rejected' | 'accepted' | 'pending'; evidence: Array<{ field: string; snippet: string }> }

const A = '/api/v1/admin/intelligence'
export const getIntelStatus = () => apiFetch<IntelStatus>(`${A}/status`)
export const getIntelSettings = () => apiFetch<IntelSettings>(`${A}/settings`)
export const putIntelSettings = (s: IntelSettings) => apiFetch<IntelSettings>(`${A}/settings`, { method: 'PUT', body: JSON.stringify(s) })
export const getHardwareProfiles = () => apiFetch<{ profiles: HardwareProfile[]; recommended: string }>(`${A}/hardware-profiles`)
export const reindexNow = () => apiFetch<{ started: true }>(`${A}/reindex`, { method: 'POST', body: '{}' })
export const testProvider = () => apiFetch<{ ok: boolean; dims?: number; latencyMs: number; error?: string }>(`${A}/provider/test`, { method: 'POST', body: '{}' })
export const activateCandidate = () => apiFetch<{ activated: true }>(`${A}/candidate/activate`, { method: 'POST', body: '{}' })
export const rollbackModel = () => apiFetch<{ rolledBack: true }>(`${A}/rollback`, { method: 'POST', body: '{}' })
export const pruneModels = () => apiFetch<{ removed: number }>(`${A}/models/prune`, { method: 'POST', body: '{}' })
export const getThemeReview = (theme: string, limit = 20) => apiFetch<{ rows: ReviewRow[]; remaining?: number }>(`${A}/themes/review?theme=${encodeURIComponent(theme)}&limit=${limit}`)
export const reviewThemeDecision = (mediaItemId: string, themeId: string, decision: 'rejected' | 'accepted' | 'clear') => apiFetch<{ saved: true }>(`${A}/themes/review`, { method: 'POST', body: JSON.stringify({ mediaItemId, themeId, decision }) })
export const listThemesForReview = () => apiFetch<{ themes: Array<{ id: string; label: string }> }>('/api/v1/discover/themes')
