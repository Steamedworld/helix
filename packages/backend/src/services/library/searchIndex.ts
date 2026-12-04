import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { logger } from '../../lib/logger'

/**
 * Lexical search index (SQLite FTS5) over media items.
 *
 * One row per searchable item (movies, shows, episodes, other). Rows are derived
 * data: they can be rebuilt at any time from media_items + media_genres + media_people
 * and are never the source of truth. Deleted items leave no visible trace because
 * every query joins back to media_items and the viewer's permitted libraries.
 */

const SEARCHABLE_KINDS = ['movie', 'show', 'episode', 'other', 'track', 'album']

let ftsAvailable: boolean | null = null

export function searchIndexAvailable(db: DrizzleDB): boolean {
  if (ftsAvailable !== null) return ftsAvailable
  try {
    db.get(sql`SELECT count(*) AS n FROM media_search LIMIT 1`)
    ftsAvailable = true
  } catch (e) {
    logger.warn({ err: e }, 'FTS5 search index unavailable; falling back to substring search')
    ftsAvailable = false
  }
  return ftsAvailable
}

/** Test hook. */
export function resetSearchIndexState(): void {
  ftsAvailable = null
}

interface IndexSource {
  id: string
  kind: string
  title: string
  original_title: string | null
  overview: string | null
  episode_title: string | null
  parent_title: string | null
  genres: string | null
  people: string | null
}

function loadSources(db: DrizzleDB, ids: string[] | null): IndexSource[] {
  const kindList = sql.join(SEARCHABLE_KINDS.map((k) => sql`${k}`), sql`, `)
  const idFilter = ids ? sql`AND mi.id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})` : sql``
  // Episodes inherit their show's title (via season → show) so "Show S01E02" style
  // queries and show-name queries both find episodes.
  return db.all<IndexSource>(sql`
    SELECT mi.id, mi.kind, mi.title, mi.original_title, mi.overview, mi.episode_title,
           show.title AS parent_title,
           (SELECT group_concat(genre, ' ') FROM media_genres g WHERE g.media_item_id = mi.id) AS genres,
           (SELECT group_concat(name, ' ') FROM media_people p WHERE p.media_item_id = mi.id) AS people
    FROM media_items mi
    LEFT JOIN media_items season ON season.id = mi.parent_id AND mi.kind = 'episode'
    LEFT JOIN media_items show ON show.id = season.parent_id
    WHERE mi.kind IN (${kindList}) ${idFilter}
  `)
}

function writeRows(db: DrizzleDB, rows: IndexSource[]): void {
  for (const r of rows) {
    db.run(sql`DELETE FROM media_search WHERE media_item_id = ${r.id}`)
    const title = r.kind === 'episode'
      ? [r.episode_title, r.title, r.parent_title].filter(Boolean).join(' ')
      : r.title
    db.run(sql`
      INSERT INTO media_search (media_item_id, title, original_title, overview, genres, people)
      VALUES (${r.id}, ${title}, ${r.original_title ?? ''}, ${r.overview ?? ''}, ${r.genres ?? ''}, ${r.people ?? ''})
    `)
  }
}

/** ids === null means "everything may have changed" (full rebuild). */
type ReindexListener = (db: DrizzleDB, ids: string[] | null) => void
const reindexListeners: ReindexListener[] = []

/** Extension point: derived indexes (e.g. Helix Intelligence) learn which items changed. Listeners must never throw. */
export function registerReindexListener(fn: ReindexListener): void {
  if (!reindexListeners.includes(fn)) reindexListeners.push(fn)
}

function notifyReindexed(db: DrizzleDB, ids: string[] | null): void {
  for (const fn of reindexListeners) {
    try { fn(db, ids) } catch (e) { logger.warn({ err: e }, 'Reindex listener failed') }
  }
}

/** Re-derive the index rows for the given items (missing items are removed). Never throws. */
export function reindexMediaItems(db: DrizzleDB, ids: string[]): void {
  if (ids.length === 0) return
  notifyReindexed(db, ids)
  if (!searchIndexAvailable(db)) return
  try {
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200)
      const rows = loadSources(db, chunk)
      const present = new Set(rows.map((r) => r.id))
      for (const id of chunk) {
        if (!present.has(id)) db.run(sql`DELETE FROM media_search WHERE media_item_id = ${id}`)
      }
      writeRows(db, rows)
    }
  } catch (e) {
    logger.warn({ err: e }, 'Search reindex failed')
  }
}

export function reindexMediaItem(db: DrizzleDB, id: string): void {
  reindexMediaItems(db, [id])
}

/** Full rebuild. Used at startup when the index is empty or out of step, and by admins. */
export function rebuildSearchIndex(db: DrizzleDB): number {
  if (!searchIndexAvailable(db)) return 0
  notifyReindexed(db, null)
  db.run(sql`DELETE FROM media_search`)
  const rows = loadSources(db, null)
  writeRows(db, rows)
  return rows.length
}

/** Rebuild when the index row count differs from the searchable item count. */
export function ensureSearchIndex(db: DrizzleDB): void {
  if (!searchIndexAvailable(db)) return
  try {
    const kindList = sql.join(SEARCHABLE_KINDS.map((k) => sql`${k}`), sql`, `)
    const items = db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_items WHERE kind IN (${kindList})`)?.n ?? 0
    const indexed = db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_search`)?.n ?? 0
    if (items !== indexed) {
      const n = rebuildSearchIndex(db)
      logger.info({ indexed: n }, 'Search index rebuilt')
    }
  } catch (e) {
    logger.warn({ err: e }, 'Search index check failed')
  }
}

/**
 * Turn free text into a safe FTS5 query: unicode word tokens, each quoted (so FTS
 * operators in user input are inert) and prefix-matched. Returns null for no tokens.
 */
export function toFtsQuery(input: string): string | null {
  const tokens = (input.normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [])
    .map((t) => t.toLowerCase())
    .filter((t) => t.length > 0)
    .slice(0, 8)
  if (tokens.length === 0) return null
  return tokens.map((t) => `"${t}"*`).join(' ')
}
