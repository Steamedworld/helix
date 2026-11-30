import { and, eq, inArray, sql } from 'drizzle-orm'
import { watchlist, mediaItems } from '../../db/schema'
import type { DrizzleDB } from '../../db/client'
import type { AuthUser } from '../../middleware/auth'
import { getViewableLibraryIds } from '../../lib/permissions'

/**
 * Per-user watchlist. Strictly personal: no route reads another member's list,
 * admins included. Entries for media the member can no longer see stay stored but
 * are hidden until access returns.
 */

const MAX_ENTRIES = 5000
const WATCHLIST_KINDS = new Set(['movie', 'show', 'episode', 'other'])

export class WatchlistError extends Error {
  constructor(public code: 'not_found' | 'invalid', message: string) { super(message) }
}

async function scopeIds(db: DrizzleDB, user: AuthUser) {
  return getViewableLibraryIds(user, db)
}

export async function addToWatchlist(db: DrizzleDB, user: AuthUser, mediaItemId: string): Promise<void> {
  const [item] = await db.select({ id: mediaItems.id, kind: mediaItems.kind, library_id: mediaItems.library_id })
    .from(mediaItems).where(eq(mediaItems.id, mediaItemId))
  const ids = await scopeIds(db, user)
  if (!item || (ids !== null && !ids.includes(item.library_id))) throw new WatchlistError('not_found', 'Media item not found')
  if (!WATCHLIST_KINDS.has(item.kind)) throw new WatchlistError('invalid', 'Only films, series and episodes can be added')
  const [{ n }] = db.all<{ n: number }>(sql`SELECT count(*) AS n FROM watchlist WHERE user_id = ${user.id}`)
  if (n >= MAX_ENTRIES) throw new WatchlistError('invalid', 'Watchlist is full')
  await db.insert(watchlist).values({ user_id: user.id, media_item_id: mediaItemId, added_at: new Date().toISOString() }).onConflictDoNothing()
}

export async function removeFromWatchlist(db: DrizzleDB, user: AuthUser, mediaItemId: string): Promise<boolean> {
  const res = await db.delete(watchlist).where(and(eq(watchlist.user_id, user.id), eq(watchlist.media_item_id, mediaItemId))).returning()
  return res.length > 0
}

export async function isOnWatchlist(db: DrizzleDB, user: AuthUser, mediaItemId: string): Promise<boolean> {
  const rows = await db.select({ id: watchlist.media_item_id }).from(watchlist)
    .where(and(eq(watchlist.user_id, user.id), eq(watchlist.media_item_id, mediaItemId)))
  return rows.length > 0
}

/** Visible watchlist ids, newest first. Completed films drop off automatically. */
export async function watchlistIds(db: DrizzleDB, user: AuthUser, limit = 100, offset = 0): Promise<{ ids: string[]; total: number }> {
  const ids = await scopeIds(db, user)
  if (ids !== null && ids.length === 0) return { ids: [], total: 0 }
  const conditions = [eq(watchlist.user_id, user.id)]
  if (ids !== null) conditions.push(inArray(mediaItems.library_id, ids))
  const rows = await db.select({ id: watchlist.media_item_id, kind: mediaItems.kind })
    .from(watchlist)
    .innerJoin(mediaItems, eq(mediaItems.id, watchlist.media_item_id))
    .where(and(...conditions))
    .orderBy(sql`${watchlist.added_at} DESC, ${watchlist.media_item_id} ASC`)
  const completed = new Set(db.all<{ id: string }>(sql`
    SELECT media_item_id AS id FROM watch_states WHERE user_id = ${user.id} AND completed = 1
  `).map((r) => r.id))
  const visible = rows.filter((r) => !(r.kind !== 'show' && completed.has(r.id))).map((r) => r.id)
  return { ids: visible.slice(offset, offset + limit), total: visible.length }
}
