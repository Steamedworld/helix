import { apiFetch } from './client'
import type { ItemCard } from './library'

export type PickReason =
  | { kind: 'theme'; themeId: string; themeLabel: string; becauseTitles: Array<{ id: string; title: string }> }
  | { kind: 'creator'; name: string; becauseTitles: Array<{ id: string; title: string }> }
  | { kind: 'genre'; genre: string }
  | { kind: 'overlooked'; addedDaysAgo: number; matched: string }
/** Wave XI-E: an extra reason from a verified cultural package, added to a pick the Curator already made. */
export interface PublishedReason { entityId: string; kind: string; name: string; becauseYouWatched: boolean; text: string }
export interface Pick { mediaItemId: string; score: number; reason: PickReason; truth: 'fact' | 'inferred'; evidence: Array<{ field: string; snippet: string }>; published?: PublishedReason[] }
export interface CuratorData {
  consent: boolean
  basis: 'history' | 'catalog'
  notices: Array<'consent_off' | 'no_history_yet' | 'index_warming' | 'nothing_to_suggest'>
  picks: Pick[]
  overlooked: Pick[]
  items: ItemCard[]
  /** Present only while published cultural context is used for this member. */
  publishedBy?: { name: string; asOf: string | null }
}
export interface ProfileSummary { themes: Array<{ id: string; label: string; weight: number }>; genres: Array<{ name: string; weight: number }>; creators: Array<{ name: string; weight: number }>; basedOnTitles: number }
export interface ProgrammeData {
  themeId: string; themeLabel: string; basis: 'history' | 'catalog'; totalMinutes: number
  items: Array<{ mediaItemId: string; minutes: number; evidence: Array<{ field: string; snippet: string }> }>
  notices: Array<'not_enough_titles' | 'index_warming'>
  cards: ItemCard[]
}

export const getCurator = () => apiFetch<CuratorData>('/api/v1/discover/curator')
export const setCuratorConsent = (enabled: boolean) => apiFetch<{ consent: boolean }>('/api/v1/discover/curator/consent', { method: 'PUT', body: JSON.stringify({ enabled }) })
export const getCuratorProfile = () => apiFetch<{ consent: boolean; profile: ProfileSummary | null }>('/api/v1/discover/curator/profile')
export const resetCuratorProfile = () => apiFetch<{ reset: true }>('/api/v1/discover/curator/profile', { method: 'DELETE' })
export const buildProgramme = (body: { themeId?: string; minutes?: number; count?: number }) => apiFetch<ProgrammeData>('/api/v1/discover/curator/programme', { method: 'POST', body: JSON.stringify(body) })

/** Save a programme as a private hand-picked collection, using the existing collection endpoints. */
export async function saveProgramme(name: string, ids: string[]): Promise<boolean> {
  const c = await apiFetch<{ id: string }>('/api/v1/collections', { method: 'POST', body: JSON.stringify({ name, kind: 'manual', visibility: 'private' }) })
  if (!c.ok) return false
  for (const id of ids) {
    const r = await apiFetch<{ added: true }>(`/api/v1/collections/${encodeURIComponent(c.data.id)}/items`, { method: 'POST', body: JSON.stringify({ media_item_id: id }) })
    if (!r.ok) return false
  }
  return true
}

export const getDiscoveryThemesLite = () => apiFetch<{ themes: Array<{ id: string; label: string }> }>('/api/v1/discover/themes')
