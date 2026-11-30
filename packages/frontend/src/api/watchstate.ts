import type { WatchState, MediaItem } from '@helix/shared'
import { apiFetch } from './client'

export interface MediaItemWithWatchState extends MediaItem {
  watch_state: WatchState
}

export function upsertWatchState(
  mediaItemId: string,
  body: {
    position_seconds: number
    duration_seconds?: number
    completed?: boolean
  }
) {
  return apiFetch<WatchState>(`/api/v1/watchstate/${mediaItemId}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export function getContinueWatching(limit = 20) {
  return apiFetch<MediaItemWithWatchState[]>(
    `/api/v1/watchstate/continue-watching?limit=${limit}`
  )
}

/** The current viewer's own watch state for one item (null when never started). */
export function getWatchState(mediaItemId: string) {
  return apiFetch<WatchState | null>(`/api/v1/watchstate/${mediaItemId}`)
}
