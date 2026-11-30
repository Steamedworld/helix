import { inArray, and, eq, isNull, sql } from 'drizzle-orm'
import { mediaItems, watchStates, mediaFiles, mediaGenres, libraries, nodes } from '../../db/schema'
import type { DrizzleDB } from '../../db/client'
import { artworkUrl } from '../../lib/artworkUrl'

/**
 * Presentation shape for lists (search, browse, collections, rows). Contains no
 * filesystem paths, provider internals or other users' data — only the viewer's own
 * progress.
 */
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
  /**
   * Playable now: a present file on this Home, or a Trusted Home copy with files
   * whose Home was last seen online. Shows and seasons are always browsable.
   */
  available: boolean
  /** Item belongs to a Trusted Home's catalog rather than this Home. */
  remote: boolean
  progress: { positionSeconds: number; durationSeconds: number | null; completed: boolean; updatedAt: string } | null
  /** Other Homes that hold the same title (Unified Home); names only, never addresses. */
  alsoOn: string[]
}

export async function buildItemCards(db: DrizzleDB, ids: string[], userId: string, baseUrl: string | null, localNodeId: string, alsoOn?: Map<string, string[]>): Promise<ItemCard[]> {
  if (ids.length === 0) return []
  const rows = await db.select().from(mediaItems).where(inArray(mediaItems.id, ids))
  const byId = new Map(rows.map((r) => [r.id, r]))
  const progress = await db.select().from(watchStates).where(and(eq(watchStates.user_id, userId), inArray(watchStates.media_item_id, ids)))
  const progressBy = new Map(progress.map((p) => [p.media_item_id, p]))
  const genreRows = await db.select().from(mediaGenres).where(inArray(mediaGenres.media_item_id, ids))
  const genresBy = new Map<string, string[]>()
  for (const g of genreRows) genresBy.set(g.media_item_id, [...(genresBy.get(g.media_item_id) ?? []), g.genre])
  const fileRows = await db.select({ media_item_id: mediaFiles.media_item_id, n: sql<number>`count(*)` })
    .from(mediaFiles)
    .where(and(inArray(mediaFiles.media_item_id, ids), isNull(mediaFiles.missing_at)))
    .groupBy(mediaFiles.media_item_id)
  const withFiles = new Set(fileRows.filter((r) => r.n > 0).map((r) => r.media_item_id))
  const libIds = [...new Set(rows.map((r) => r.library_id))]
  const libRows = libIds.length ? await db.select({ id: libraries.id, node_id: libraries.node_id }).from(libraries).where(inArray(libraries.id, libIds)) : []
  const remoteLibs = new Set(libRows.filter((l) => l.node_id !== localNodeId).map((l) => l.id))
  const remoteNodeIds = [...new Set(libRows.filter((l) => l.node_id !== localNodeId).map((l) => l.node_id))]
  const nodeRows = remoteNodeIds.length ? await db.select({ id: nodes.id, status: nodes.status }).from(nodes).where(inArray(nodes.id, remoteNodeIds)) : []
  const onlineNodes = new Set(nodeRows.filter((n) => n.status === 'online').map((n) => n.id))
  const onlineLibs = new Set(libRows.filter((l) => onlineNodes.has(l.node_id)).map((l) => l.id))

  const out: ItemCard[] = []
  for (const id of ids) {
    const r = byId.get(id)
    if (!r) continue
    const p = progressBy.get(id)
    const isContainer = r.kind === 'show' || r.kind === 'season'
    const isRemote = remoteLibs.has(r.library_id)
    out.push({
      id: r.id,
      kind: r.kind,
      title: r.title,
      year: r.year,
      overview: r.overview,
      libraryId: r.library_id,
      parentId: r.parent_id,
      seasonNumber: r.season_number,
      episodeNumber: r.episode_number,
      episodeTitle: r.episode_title,
      runtimeSeconds: r.runtime_seconds,
      contentRating: r.content_rating,
      posterUrl: artworkUrl(r.id, 'poster', r.poster_path, baseUrl, userId),
      backdropUrl: artworkUrl(r.id, 'backdrop', r.backdrop_path, baseUrl, userId),
      genres: (genresBy.get(id) ?? []).sort((a, b) => a.localeCompare(b)),
      addedAt: r.created_at,
      available: isContainer || (withFiles.has(id) && (!isRemote || onlineLibs.has(r.library_id))),
      remote: isRemote,
      progress: p ? { positionSeconds: p.position_seconds, durationSeconds: p.duration_seconds, completed: p.completed, updatedAt: p.updated_at } : null,
      alsoOn: alsoOn?.get(id) ?? [],
    })
  }
  return out
}
