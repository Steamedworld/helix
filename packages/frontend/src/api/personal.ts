import { apiFetch } from './client'
import type { ItemCard } from './library'

export type HomeRowKind = 'continue' | 'next_up' | 'watchlist' | 'because' | 'recommended' | 'recently_added' | 'collections'

export interface HomeRow {
  id: string
  kind: HomeRowKind
  title: string
  items: ItemCard[]
  reasons?: Record<string, string>
  href?: string
}

export function getHomeFeed() {
  return apiFetch<{ rows: HomeRow[] }>('/api/v1/home')
}

export function getWatchlist(limit = 100, offset = 0) {
  return apiFetch<{ items: ItemCard[]; total: number }>(`/api/v1/me/watchlist?limit=${limit}&offset=${offset}`)
}

export function getWatchlistState(mediaItemId: string) {
  return apiFetch<{ onWatchlist: boolean }>(`/api/v1/me/watchlist/${encodeURIComponent(mediaItemId)}`)
}

export function setWatchlist(mediaItemId: string, on: boolean) {
  return apiFetch<{ onWatchlist: boolean }>(`/api/v1/me/watchlist/${encodeURIComponent(mediaItemId)}`, { method: on ? 'PUT' : 'DELETE', body: on ? '{}' : undefined })
}

export function getHistory(limit = 50, offset = 0) {
  return apiFetch<{ items: ItemCard[]; total: number }>(`/api/v1/me/history?limit=${limit}&offset=${offset}`)
}

export function removeHistoryEntry(mediaItemId: string) {
  return apiFetch<{ removed: true }>(`/api/v1/me/history/${encodeURIComponent(mediaItemId)}`, { method: 'DELETE' })
}
