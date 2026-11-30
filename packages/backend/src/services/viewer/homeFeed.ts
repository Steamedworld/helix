import { and, eq, inArray, sql } from 'drizzle-orm'
import { watchStates, mediaItems } from '../../db/schema'
import type { DrizzleDB } from '../../db/client'
import type { AuthUser } from '../../middleware/auth'
import { getViewableLibraryIds } from '../../lib/permissions'
import { buildItemCards, type ItemCard } from '../library/itemCards'
import { unifyIds } from '../library/unify'
import { searchLibrary } from '../library/search'
import { listCollections, collectionItemIds } from '../library/collections'
import { getUpNextEpisode } from '../episodeOrder'
import { getPreferences } from './preferences'
import type { PersonalPreferences, HomeRowKind } from './personalPreferences'
import './personalPreferences'
import { watchlistIds } from './watchlist'
import { recommend, recentSeeds } from './recommendations'

/**
 * The member's personal Home: rows assembled only from their own activity, the
 * catalog they may see, and household collections. Nothing here reads another
 * member's history or watchlist.
 */

export interface HomeRow {
  id: string
  kind: HomeRowKind
  title: string
  items: ItemCard[]
  /** Optional per-item explanation (recommendations). */
  reasons?: Record<string, string>
  /** Link for "See all". */
  href?: string
}

const ROW_LIMIT = 20

async function continueIds(db: DrizzleDB, user: AuthUser, viewable: string[] | null): Promise<string[]> {
  if (viewable !== null && viewable.length === 0) return []
  const conditions = [eq(watchStates.user_id, user.id), eq(watchStates.completed, false), sql`${watchStates.position_seconds} > 0`]
  if (viewable !== null) conditions.push(inArray(mediaItems.library_id, viewable))
  const rows = await db.select({ id: watchStates.media_item_id })
    .from(watchStates)
    .innerJoin(mediaItems, eq(mediaItems.id, watchStates.media_item_id))
    .where(and(...conditions, inArray(mediaItems.kind, ['movie', 'episode', 'other'])))
    .orderBy(sql`${watchStates.updated_at} DESC, ${watchStates.media_item_id} ASC`)
    .limit(ROW_LIMIT)
  return rows.map((r) => r.id)
}

/** Next episode of series the member has been watching, most recent activity first. */
async function nextUpIds(db: DrizzleDB, user: AuthUser, viewable: string[] | null, exclude: Set<string>): Promise<string[]> {
  const shows = db.all<{ show_id: string; last: string }>(sql`
    SELECT show.id AS show_id, max(w.updated_at) AS last
    FROM watch_states w
    JOIN media_items ep ON ep.id = w.media_item_id AND ep.kind = 'episode'
    JOIN media_items season ON season.id = ep.parent_id
    JOIN media_items show ON show.id = season.parent_id
    WHERE w.user_id = ${user.id} AND w.completed = 1
      ${viewable === null ? sql`` : viewable.length ? sql`AND show.library_id IN (${sql.join(viewable.map((v) => sql`${v}`), sql`, `)})` : sql`AND 1 = 0`}
    GROUP BY show.id
    ORDER BY last DESC
    LIMIT 30
  `)
  const out: string[] = []
  for (const s of shows) {
    const ep = await getUpNextEpisode(db, s.show_id, user.id)
    if (ep && !exclude.has(ep.id) && !(ep.watchState && ep.watchState.position > 0 && !ep.watchState.completed)) out.push(ep.id)
    if (out.length >= ROW_LIMIT) break
  }
  return out
}

function reasonText(r: ReturnType<typeof recommend>[number]['reason']): string {
  return r.kind === 'because' ? `Because you watched ${r.seedTitle}` : `More ${r.genre}`
}

export async function buildHomeFeed(db: DrizzleDB, user: AuthUser, baseUrl: string | null, localNodeId: string): Promise<{ rows: HomeRow[] }> {
  const prefs = (await getPreferences(db, user.id)) as unknown as PersonalPreferences
  const hidden = new Set(prefs.homeHiddenRows ?? [])
  const viewable = await getViewableLibraryIds(user, db)
  const rows: HomeRow[] = []
  // Continue and Next up name the exact copy being watched; other rows show one card per title.
  const exact = (ids: string[]) => buildItemCards(db, ids, user.id, baseUrl, localNodeId)
  const cards = (ids: string[]) => {
    const u = unifyIds(db, ids, localNodeId, viewable)
    return buildItemCards(db, u.ids, user.id, baseUrl, localNodeId, u.alsoOn)
  }

  const cont = hidden.has('continue') ? [] : await continueIds(db, user, viewable)
  if (cont.length) rows.push({ id: 'continue', kind: 'continue', title: 'Continue watching', items: await exact(cont) })

  if (!hidden.has('next_up')) {
    const next = await nextUpIds(db, user, viewable, new Set(cont))
    if (next.length) rows.push({ id: 'next_up', kind: 'next_up', title: 'Next up', items: await exact(next) })
  }

  if (!hidden.has('watchlist')) {
    const wl = await watchlistIds(db, user, ROW_LIMIT, 0)
    if (wl.ids.length) rows.push({ id: 'watchlist', kind: 'watchlist', title: 'Your watchlist', items: await cards(wl.ids), href: '/watchlist' })
  }

  if (prefs.recommendationsEnabled !== false) {
    const shown = new Set<string>()
    if (!hidden.has('because')) {
      for (const seed of recentSeeds(db, user.id, viewable, 2)) {
        const recs = recommend(db, { userId: user.id, viewableLibraryIds: viewable, seedId: seed.id, limit: 12 })
        if (recs.length < 2) continue
        recs.forEach((r) => shown.add(r.mediaItemId))
        rows.push({ id: `because:${seed.id}`, kind: 'because', title: `Because you watched ${seed.title}`, items: await cards(recs.map((r) => r.mediaItemId)) })
      }
    }
    if (!hidden.has('recommended')) {
      const recs = recommend(db, { userId: user.id, viewableLibraryIds: viewable, limit: ROW_LIMIT + shown.size })
        .filter((r) => !shown.has(r.mediaItemId))
        .slice(0, ROW_LIMIT)
      if (recs.length) {
        const u = unifyIds(db, recs.map((r) => r.mediaItemId), localNodeId, viewable)
        const reasons: Record<string, string> = {}
        for (const r of recs) {
          const key = u.repOf.get(r.mediaItemId) ?? r.mediaItemId
          if (!(key in reasons)) reasons[key] = reasonText(r.reason)
        }
        rows.push({
          id: 'recommended', kind: 'recommended', title: 'Picked for you',
          items: await buildItemCards(db, u.ids, user.id, baseUrl, localNodeId, u.alsoOn),
          reasons,
        })
      }
    }
  }

  if (!hidden.has('recently_added')) {
    const recent = await searchLibrary(db, { sort: 'added', limit: ROW_LIMIT, offset: 0, viewableLibraryIds: viewable, userId: user.id, kinds: ['movie', 'show'] })
    if (recent.ids.length) rows.push({ id: 'recently_added', kind: 'recently_added', title: 'Recently added', items: await cards(recent.ids), href: '/search?sort=added' })
  }

  if (!hidden.has('collections')) {
    const household = (await listCollections(db, user)).filter((c) => c.visibility === 'household').slice(0, 3)
    for (const c of household) {
      const { ids } = await collectionItemIds(db, user, c, ROW_LIMIT, 0)
      if (ids.length) rows.push({ id: `collection:${c.id}`, kind: 'collections', title: c.name, items: await cards(ids), href: `/collections/${c.id}` })
    }
  }

  return { rows }
}
