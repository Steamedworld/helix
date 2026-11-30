import type { WatchState, MediaItem, ApiResponse } from '@helix/shared'
import { apiFetch } from './client'

export interface MediaItemWithWatchState extends MediaItem {
  watch_state: WatchState
}

/**
 * Progress writes use the same revision semantics as the native clients (Wave IV continuity):
 *  - every write carries `base_revision`, the revision this client last saw;
 *  - the Home answers 409 `progress_conflict` (with the authoritative state) when another device
 *    advanced the progress since, and never overwrites it;
 *  - a conflict LATCHES the item: further automatic writes are skipped locally (no retry loop) until
 *    the viewer chooses to adopt the newer progress or deliberately keep this device's position;
 *  - `intent: 'deliberate'` (mark watched, restart, reset) is an explicit user action and is sent as `force`.
 */
export type ProgressIntent = 'progress' | 'deliberate'
export interface ProgressConflict { mediaItemId: string; current: WatchState }
export type ProgressWrite = ApiResponse<WatchState> | { ok: false; error: string; conflict: ProgressConflict }

const revisions = new Map<string, number>()
const latched = new Map<string, WatchState>()
const forceNext = new Set<string>()
type Listener = (c: ProgressConflict) => void
const listeners = new Set<Listener>()

export function onProgressConflict(fn: Listener): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
export function isProgressConflicted(mediaItemId: string) { return latched.has(mediaItemId) }
export function knownRevision(mediaItemId: string) { return revisions.get(mediaItemId) }
/** Test helper. */
export function resetProgressState() { revisions.clear(); latched.clear(); forceNext.clear() }

function remember(ws: WatchState | null | undefined) {
  if (ws && typeof ws.revision === 'number') revisions.set(ws.media_item_id, ws.revision)
}

/** The viewer's decision after a conflict: take the newer progress, or keep this device's position. */
export function resolveProgressConflict(mediaItemId: string, choice: 'adopt' | 'keep'): WatchState | null {
  const current = latched.get(mediaItemId) ?? null
  latched.delete(mediaItemId)
  if (choice === 'adopt') { remember(current); forceNext.delete(mediaItemId) }
  else forceNext.add(mediaItemId)
  return current
}

export async function upsertWatchState(
  mediaItemId: string,
  body: { position_seconds: number; duration_seconds?: number; completed?: boolean },
  intent: ProgressIntent = 'progress'
): Promise<ProgressWrite> {
  const pending = latched.get(mediaItemId)
  if (intent === 'progress' && pending) {
    return { ok: false, error: 'Progress changed on another device', conflict: { mediaItemId, current: pending } }
  }
  const payload: Record<string, unknown> = { ...body }
  if (intent === 'deliberate' || forceNext.has(mediaItemId)) {
    payload.force = true
  } else {
    let base = revisions.get(mediaItemId)
    if (base === undefined) {
      // Never write from an unknown baseline: learn the current revision first.
      const cur = await apiFetch<WatchState | null>(`/api/v1/watchstate/${mediaItemId}`)
      if (cur.ok && cur.data) { remember(cur.data); base = cur.data.revision }
    }
    if (typeof base === 'number') payload.base_revision = base
  }
  const res = await apiFetch<WatchState>(`/api/v1/watchstate/${mediaItemId}`, { method: 'PUT', body: JSON.stringify(payload) })
  const raw = res as unknown as { ok: boolean; code?: string; current?: WatchState }
  if (!raw.ok && raw.code === 'progress_conflict' && raw.current) {
    remember(raw.current)
    latched.set(mediaItemId, raw.current)
    const conflict = { mediaItemId, current: raw.current }
    listeners.forEach((l) => l(conflict))
    return { ok: false, error: 'Progress changed on another device', conflict }
  }
  if (res.ok) { remember(res.data); forceNext.delete(mediaItemId) }
  return res
}

export function getContinueWatching(limit = 20) {
  return apiFetch<MediaItemWithWatchState[]>(
    `/api/v1/watchstate/continue-watching?limit=${limit}`
  ).then((r) => { if (r.ok) r.data.forEach((i) => remember(i.watch_state)); return r })
}

/** The current viewer's own watch state for one item (null when never started). */
export function getWatchState(mediaItemId: string) {
  return apiFetch<WatchState | null>(`/api/v1/watchstate/${mediaItemId}`)
    .then((r) => { if (r.ok) remember(r.data); return r })
}
