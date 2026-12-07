import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { inList } from './scope'

/**
 * Administrator-rejected relations between `focus` and each of `others`, as `${otherId}:${relation}` keys. A pair is
 * unordered. Callers check a candidate edge against the exact relation it would assert, so rejecting one relation can
 * never remove, or be satisfied by, a different one.
 */
export function rejectedRelations(db: DrizzleDB, focus: string, others: string[]): Set<string> {
  const out = new Set<string>()
  for (let i = 0; i < others.length; i += 400) {
    const chunk = others.slice(i, i + 400)
    for (const r of db.all<{ other: string; relation: string }>(sql`
      SELECT CASE WHEN a_id = ${focus} THEN b_id ELSE a_id END AS other, relation FROM intel_edge_reviews
      WHERE decision = 'rejected' AND ((a_id = ${focus} AND b_id IN (${inList(chunk)})) OR (b_id = ${focus} AND a_id IN (${inList(chunk)})))`)) {
      out.add(`${r.other}:${r.relation}`)
    }
  }
  return out
}
