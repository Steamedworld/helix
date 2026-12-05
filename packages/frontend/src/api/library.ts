import { apiFetch } from './client'

export type BrowseKind = 'movie' | 'show' | 'episode' | 'other'
export type SortKey = 'relevance' | 'title' | 'year' | 'added'

export interface ItemCard {
  id: string
  kind: string
  title: string
  year: number | null
  overview: string | null
  libraryId: string
  parentId: string | null
  seasonNumber: number | null
  episodeNumber: number | null
  episodeTitle: string | null
  runtimeSeconds: number | null
  contentRating: string | null
  posterUrl: string | null
  backdropUrl: string | null
  genres: string[]
  addedAt: string
  available: boolean
  remote: boolean
  progress: { positionSeconds: number; durationSeconds: number | null; completed: boolean; updatedAt: string } | null
  /** Other Homes that hold the same title. */
  alsoOn?: string[]
  /** Why this item matched (Helix Intelligence modes only). */
  why?: ItemWhy
}

/** `text` = matched your words; `meaning` = matched by what the description is about (a model's inference). */
export interface ItemWhy {
  by?: Array<'text' | 'meaning'>
  terms?: string[]
  fields?: string[]
  similarity?: number
  /** Similar-titles results. */
  method?: 'meaning' | 'metadata'
  shared?: { genres: string[]; people: string[] }
}

export type SearchMode = 'lexical' | 'strong' | 'hybrid' | 'semantic'
export interface DiscoveryCapabilities { mode: 'lexical' | 'strong' | 'hybrid'; semantic: boolean; similar: boolean; constellations?: boolean; curator?: boolean; ask?: boolean }

export type CopyState = 'ready' | 'missing' | 'offline' | 'unverified' | 'unsupported'

export interface SourceCopy {
  mediaItemId: string
  home: string
  local: boolean
  state: CopyState
  quality: string | null
  resolutionHeight: number | null
}

export interface SourcesResult {
  mediaItemId: string
  copies: SourceCopy[]
  chosen: { mediaItemId: string; local: boolean; home: string } | null
  reason: string
  resume: { mediaItemId: string; positionSeconds: number; durationSeconds: number | null; updatedAt: string } | null
}

export function getSources(mediaItemId: string) {
  return apiFetch<SourcesResult>(`/api/v1/media/${encodeURIComponent(mediaItemId)}/sources`)
}

export interface FailoverAlternative {
  mediaItemId: string
  home: string
  local: boolean
  health: string
  equivalence: 'verified' | 'probable' | 'mismatch' | 'self'
  resolutionHeight: number | null
  resumeAt: number
  resumeVerified: boolean
}
export interface FailoverPlan {
  action: 'auto' | 'offer' | 'none'
  reason: string
  alternatives: FailoverAlternative[]
  excludedDifferentCut: number
  autoSwitchesRemaining: number
}

/** Ask where playback can safely continue. Writes nothing. */
export function planFailover(mediaItemId: string, body: { positionSeconds: number; failedItemIds?: string[]; intent?: 'interrupted' | 'recovery_check' }) {
  return apiFetch<FailoverPlan>(`/api/v1/media/${encodeURIComponent(mediaItemId)}/failover`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
}

export interface SearchParams {
  q?: string
  kind?: BrowseKind[]
  genre?: string[]
  person?: string
  yearFrom?: number
  yearTo?: number
  libraryId?: string
  unwatched?: boolean
  sort?: SortKey
  mode?: SearchMode
  explain?: boolean
  limit?: number
  offset?: number
}

export function searchParamsToQuery(p: SearchParams): string {
  const qs = new URLSearchParams()
  if (p.q) qs.set('q', p.q)
  if (p.kind?.length) qs.set('kind', p.kind.join(','))
  if (p.genre?.length) qs.set('genre', p.genre.join(','))
  if (p.person) qs.set('person', p.person)
  if (p.yearFrom !== undefined) qs.set('year_from', String(p.yearFrom))
  if (p.yearTo !== undefined) qs.set('year_to', String(p.yearTo))
  if (p.libraryId) qs.set('library_id', p.libraryId)
  if (p.unwatched) qs.set('unwatched', 'true')
  if (p.sort) qs.set('sort', p.sort)
  if (p.mode && p.mode !== 'lexical') qs.set('mode', p.mode)
  if (p.explain) qs.set('explain', '1')
  if (p.limit !== undefined) qs.set('limit', String(p.limit))
  if (p.offset !== undefined) qs.set('offset', String(p.offset))
  return qs.toString()
}

export function searchLibrary(p: SearchParams) {
  return apiFetch<{ items: ItemCard[]; total: number; providers: string[]; degraded?: string | null }>(`/api/v1/search?${searchParamsToQuery(p)}`)
}

export function getDiscoveryCapabilities() {
  return apiFetch<DiscoveryCapabilities>('/api/v1/discover/capabilities')
}

export function getSimilarTitles(id: string, limit = 12) {
  return apiFetch<{ items: ItemCard[]; method: 'meaning' | 'metadata' | null }>(`/api/v1/discover/similar/${encodeURIComponent(id)}?limit=${limit}`)
}

export function listGenres() {
  return apiFetch<Array<{ genre: string; count: number }>>('/api/v1/genres')
}

export interface SmartRules {
  kinds?: BrowseKind[]
  genres?: string[]
  person?: string
  yearFrom?: number
  yearTo?: number
  libraryIds?: string[]
  unwatched?: boolean
  sort?: Exclude<SortKey, 'relevance'>
  limit?: number
}

export interface CollectionSummary {
  id: string
  name: string
  description: string | null
  kind: 'manual' | 'smart' | 'intelligent'
  visibility: 'private' | 'household'
  rules: SmartRules | null
  editable: boolean
  updatedAt: string
  itemCount?: number
}

export interface CollectionDetail extends CollectionSummary {
  items: ItemCard[]
}

export function listCollections() {
  return apiFetch<CollectionSummary[]>('/api/v1/collections')
}

export function getCollection(id: string) {
  return apiFetch<CollectionDetail>(`/api/v1/collections/${encodeURIComponent(id)}`)
}

export function createCollection(body: { name: string; description?: string; kind?: 'manual' | 'smart'; visibility?: 'private' | 'household'; rules?: SmartRules }) {
  return apiFetch<CollectionSummary>('/api/v1/collections', { method: 'POST', body: JSON.stringify(body) })
}

export function updateCollection(id: string, body: { name?: string; description?: string | null; rules?: SmartRules }) {
  return apiFetch<CollectionSummary>(`/api/v1/collections/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) })
}

export function deleteCollection(id: string) {
  return apiFetch<{ deleted: true }>(`/api/v1/collections/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function addToCollection(id: string, mediaItemId: string) {
  return apiFetch<{ added: true }>(`/api/v1/collections/${encodeURIComponent(id)}/items`, { method: 'POST', body: JSON.stringify({ media_item_id: mediaItemId }) })
}

export function removeFromCollection(id: string, mediaItemId: string) {
  return apiFetch<{ removed: true }>(`/api/v1/collections/${encodeURIComponent(id)}/items/${encodeURIComponent(mediaItemId)}`, { method: 'DELETE' })
}

export function reorderCollection(id: string, order: string[]) {
  return apiFetch<{ reordered: true }>(`/api/v1/collections/${encodeURIComponent(id)}/order`, { method: 'PUT', body: JSON.stringify({ order }) })
}

export function collectionsForItem(mediaItemId: string) {
  return apiFetch<Array<{ id: string; name: string; visibility: 'private' | 'household'; contains: boolean }>>(`/api/v1/media/${encodeURIComponent(mediaItemId)}/collections`)
}

export interface Credits {
  genres: string[]
  people: Array<{ name: string; role: 'cast' | 'director' | 'writer' | 'creator'; character: string | null }>
  lockedFields?: string[]
}

export function getCredits(mediaItemId: string) {
  return apiFetch<Credits>(`/api/v1/media/${encodeURIComponent(mediaItemId)}/credits`)
}

export function editMetadata(mediaItemId: string, body: Record<string, unknown>) {
  return apiFetch<{ lockedFields: string[]; genres: string[]; people: Credits['people'] }>(`/api/v1/media/${encodeURIComponent(mediaItemId)}/metadata`, { method: 'PATCH', body: JSON.stringify(body) })
}
