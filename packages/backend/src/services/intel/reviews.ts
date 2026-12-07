import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { THEMES_V1 } from './taxonomy'
import { FRESH_ASSERTION } from './classifier'
import { makeScope, intelKindsSql } from './scope'
import { warmScope } from './constellation'

export { rejectedRelations } from './reviewState'

/**
 * Administrator review of inferred themes and relationships. Decisions live in their own tables, are never
 * touched by a rebuild, and are applied when assertions are READ, so a rejected assertion cannot come back
 * and an accepted one keeps administrator provenance.
 */
export type Decision = 'rejected' | 'accepted' | 'clear'
export const EDGE_RELATIONS = ['shared_theme', 'shared_creator', 'collaboration', 'similar', 'contrast'] as const

export class ReviewError extends Error {}

/** Only kinds the intelligence layer serves (movie, show, other) can be reviewed; a decision on an episode or season could never be seen or undone. */
const itemExists = (db: DrizzleDB, id: string) => !!db.get<{ id: string }>(sql`SELECT mi.id FROM media_items mi WHERE mi.id = ${id} AND ${intelKindsSql}`)

export function reviewTheme(db: DrizzleDB, adminId: string, mediaItemId: string, themeId: string, decision: Decision): void {
  if (!THEMES_V1.some((t) => t.id === themeId)) throw new ReviewError('Unknown theme')
  if (!itemExists(db, mediaItemId)) throw new ReviewError('Media item not found')
  if (decision === 'clear') { db.run(sql`DELETE FROM intel_theme_reviews WHERE media_item_id = ${mediaItemId} AND theme_id = ${themeId}`); return }
  if (decision !== 'rejected' && decision !== 'accepted') throw new ReviewError('decision must be rejected, accepted or clear')
  db.run(sql`INSERT INTO intel_theme_reviews (media_item_id, theme_id, decision, reviewer_user_id, at) VALUES (${mediaItemId}, ${themeId}, ${decision}, ${adminId}, ${new Date().toISOString()})
    ON CONFLICT(media_item_id, theme_id) DO UPDATE SET decision = excluded.decision, reviewer_user_id = excluded.reviewer_user_id, at = excluded.at`)
}

export function reviewEdge(db: DrizzleDB, adminId: string, a: string, b: string, relation: string, decision: Decision): void {
  if (!(EDGE_RELATIONS as readonly string[]).includes(relation)) throw new ReviewError('Unknown relation')
  if (a === b) throw new ReviewError('A title cannot relate to itself')
  if (!itemExists(db, a) || !itemExists(db, b)) throw new ReviewError('Media item not found')
  const [x, y] = a < b ? [a, b] : [b, a] // pair is unordered
  if (decision === 'clear') { db.run(sql`DELETE FROM intel_edge_reviews WHERE a_id = ${x} AND b_id = ${y} AND relation = ${relation}`); return }
  if (decision !== 'rejected' && decision !== 'accepted') throw new ReviewError('decision must be rejected, accepted or clear')
  db.run(sql`INSERT INTO intel_edge_reviews (a_id, b_id, relation, decision, reviewer_user_id, at) VALUES (${x}, ${y}, ${relation}, ${decision}, ${adminId}, ${new Date().toISOString()})
    ON CONFLICT(a_id, b_id, relation) DO UPDATE SET decision = excluded.decision, reviewer_user_id = excluded.reviewer_user_id, at = excluded.at`)
}

export interface ReviewRow { mediaItemId: string; title: string; year: number | null; themeId: string; strength: number; decision: 'rejected' | 'accepted' | 'pending'; evidence: Array<{ field: string; snippet: string }> }

/**
 * Admin review queue for one theme: weakest assertions first (most likely wrong), then rejected/accepted ones.
 * Work per request is bounded: at most one warm-up budget of stale items is classified (in small chunks that yield to the
 * event loop) and `remaining` says how many are still unread, so a first call on a large library can never block the
 * server. Call again until `remaining` is 0 for a complete queue.
 */
export async function reviewQueue(db: DrizzleDB, themeId: string, limit = 50): Promise<{ rows: ReviewRow[]; remaining: number }> {
  if (!THEMES_V1.some((t) => t.id === themeId)) throw new ReviewError('Unknown theme')
  const { remaining } = await warmScope(db, makeScope(null))
  const rows = db.all<{ id: string; title: string; year: number | null; s: number; ev: string; d: string | null }>(sql`
    SELECT mi.id AS id, mi.title AS title, mi.year AS year, a.strength AS s, a.evidence_json AS ev, r.decision AS d
    FROM intel_theme_assertions a JOIN media_items mi ON mi.id = a.media_item_id
    LEFT JOIN intel_theme_reviews r ON r.media_item_id = a.media_item_id AND r.theme_id = a.theme_id
    WHERE a.theme_id = ${themeId} AND ${FRESH_ASSERTION} AND ${intelKindsSql}
    ORDER BY (r.decision IS NOT NULL), a.strength ASC, mi.id ASC LIMIT ${Math.max(1, Math.min(200, Math.floor(limit) || 50))}`)
  return {
    remaining,
    rows: rows.map((r) => ({ mediaItemId: r.id, title: r.title, year: r.year, themeId, strength: r.s, decision: (r.d as 'rejected' | 'accepted' | null) ?? 'pending', evidence: JSON.parse(r.ev) as ReviewRow['evidence'] })),
  }
}
