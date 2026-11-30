import { and, eq, inArray, sql } from 'drizzle-orm'
import { watchStates, mediaItems } from '../../db/schema'
import type { DrizzleDB } from '../../db/client'
import type { AuthUser } from '../../middleware/auth'
import { getViewableLibraryIds } from '../../lib/permissions'

/**
 * The member's own viewing history (their watch_states rows). Removing an entry
 * deletes only the member's local progress for that title; it never touches a
 * Trusted Home's records and is never triggered by opening a page.
 */
export async function historyIds(db: DrizzleDB, user: AuthUser, limit = 50, offset = 0): Promise<{ ids: string[]; total: number }> {
  const ids = await getViewableLibraryIds(user, db)
  if (ids !== null && ids.length === 0) return { ids: [], total: 0 }
  const conditions = [eq(watchStates.user_id, user.id), sql`(${watchStates.position_seconds} > 0 OR ${watchStates.completed} = 1)`]
  if (ids !== null) conditions.push(inArray(mediaItems.library_id, ids))
  const rows = await db.select({ id: watchStates.media_item_id })
    .from(watchStates)
    .innerJoin(mediaItems, eq(mediaItems.id, watchStates.media_item_id))
    .where(and(...conditions))
    .orderBy(sql`${watchStates.updated_at} DESC, ${watchStates.media_item_id} ASC`)
  return { ids: rows.slice(offset, offset + limit).map((r) => r.id), total: rows.length }
}

export async function removeFromHistory(db: DrizzleDB, user: AuthUser, mediaItemId: string): Promise<boolean> {
  const res = await db.delete(watchStates)
    .where(and(eq(watchStates.user_id, user.id), eq(watchStates.media_item_id, mediaItemId)))
    .returning({ id: watchStates.id })
  return res.length > 0
}
