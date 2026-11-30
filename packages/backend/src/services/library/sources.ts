import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import type { AuthUser } from '../../middleware/auth'
import { canPlayLibrary, getViewableLibraryIds } from '../../lib/permissions'
import { equivalentCopies, type UnifyRow } from './unify'

/**
 * Conservative source selection across Homes.
 *
 * For a title, list every copy the viewer may play and choose one:
 *   1. a copy on this Home with a present file (best resolution first);
 *   2. otherwise a Trusted Home copy whose Home was last seen online and supports
 *      remote playback (proxied through this Home; the browser never receives
 *      the Trusted Home's credentials).
 * A Home that is offline, in error, never checked, or without remote playback is
 * never chosen automatically. Nothing here makes a network call: the choice uses
 * the last known state, and playback itself re-verifies.
 */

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
  /** The viewer's own most recent unfinished position on any copy of this title. */
  resume: { mediaItemId: string; positionSeconds: number; durationSeconds: number | null; updatedAt: string } | null
}

function stateOf(db: DrizzleDB, copy: UnifyRow, localNodeId: string): { state: CopyState; quality: string | null; height: number | null } {
  const best = db.get<{ quality: string | null; height: number | null; present: number }>(sql`
    SELECT v.quality_label AS quality, v.resolution_height AS height,
           sum(CASE WHEN f.missing_at IS NULL THEN 1 ELSE 0 END) AS present
    FROM media_versions v JOIN media_files f ON f.media_version_id = v.id
    WHERE v.media_item_id = ${copy.id}
    GROUP BY v.id
    ORDER BY present DESC, coalesce(v.resolution_height, 0) DESC
    LIMIT 1
  `)
  if (copy.node_id === localNodeId) {
    return { state: best && best.present > 0 ? 'ready' : 'missing', quality: best?.quality ?? null, height: best?.height ?? null }
  }
  const node = db.get<{ status: string; capabilities_json: string | null }>(sql`SELECT status, capabilities_json FROM nodes WHERE id = ${copy.node_id}`)
  let supports = false
  try { supports = !!node?.capabilities_json && JSON.parse(node.capabilities_json).supportsRemotePlayback === true } catch { supports = false }
  const state: CopyState = !best ? 'missing'
    : !supports ? 'unsupported'
    : node?.status === 'online' ? 'ready'
    : node?.status === 'unknown' ? 'unverified'
    : 'offline'
  return { state, quality: best?.quality ?? null, height: best?.height ?? null }
}

export async function resolveSources(db: DrizzleDB, user: AuthUser, mediaItemId: string, localNodeId: string): Promise<SourcesResult | null> {
  const viewable = await getViewableLibraryIds(user, db)
  const copies = equivalentCopies(db, mediaItemId, viewable)
  if (copies.length === 0) return null

  const out: SourceCopy[] = []
  for (const c of copies) {
    if (!(await canPlayLibrary(user, c.library_id, db))) continue
    const s = stateOf(db, c, localNodeId)
    out.push({
      mediaItemId: c.id,
      home: c.node_id === localNodeId ? 'This Home' : c.node_name ?? 'A Trusted Home',
      local: c.node_id === localNodeId,
      state: s.state,
      quality: s.quality,
      resolutionHeight: s.height,
    })
  }

  const byQuality = (a: SourceCopy, b: SourceCopy) => (b.resolutionHeight ?? 0) - (a.resolutionHeight ?? 0) || a.mediaItemId.localeCompare(b.mediaItemId)
  const localReady = out.filter((c) => c.local && c.state === 'ready').sort(byQuality)
  const remoteReady = out.filter((c) => !c.local && c.state === 'ready').sort(byQuality)
  const pick = localReady[0] ?? remoteReady[0] ?? null
  let reason: string
  if (pick?.local) reason = 'Playing from this Home.'
  else if (pick) reason = out.some((c) => c.local)
    ? `This Home’s copy is unavailable, so ${pick.home} will be used.`
    : `Streams from ${pick.home} through this Home.`
  else if (out.length === 0) reason = 'You don’t have permission to play this title.'
  else if (out.some((c) => c.state === 'unverified')) reason = 'The Home that has this title hasn’t been checked yet. Try again shortly.'
  else if (out.some((c) => c.state === 'offline')) reason = 'The Home that has this title is offline right now.'
  else if (out.some((c) => c.state === 'unsupported')) reason = 'The Home that has this title doesn’t allow remote playback.'
  else reason = 'No copy of this title is available right now.'

  const ids = copies.map((c) => c.id)
  const resume = db.get<{ media_item_id: string; position_seconds: number; duration_seconds: number | null; updated_at: string }>(sql`
    SELECT media_item_id, position_seconds, duration_seconds, updated_at FROM watch_states
    WHERE user_id = ${user.id} AND completed = 0 AND position_seconds > 0
      AND media_item_id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
    ORDER BY updated_at DESC LIMIT 1
  `)

  return {
    mediaItemId,
    copies: out,
    chosen: pick ? { mediaItemId: pick.mediaItemId, local: pick.local, home: pick.home } : null,
    reason,
    resume: resume ? { mediaItemId: resume.media_item_id, positionSeconds: resume.position_seconds, durationSeconds: resume.duration_seconds, updatedAt: resume.updated_at } : null,
  }
}
