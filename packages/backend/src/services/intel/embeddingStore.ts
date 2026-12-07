import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { scopeSql, intelKindsSql, type Scope } from './scope'
import { yieldLoop } from './guard'
import { ProviderError } from './providers/types'
import type { SQL } from 'drizzle-orm'

/**
 * Exact scoped nearest-neighbour search over stored unit vectors. The scope predicate is part of the
 * SQL that selects rows to scan, so only authorised rows are ever read, ranked or counted; there is no
 * global candidate cap that hidden rows could occupy. Scans proceed in keyset chunks and yield to the
 * event loop between chunks; an AbortSignal cancels mid-scan.
 */
const CHUNK = 1500

export function toBlob(v: Float32Array): Buffer {
  return Buffer.from(v.buffer, v.byteOffset, v.byteLength)
}

export function fromBlob(b: Buffer, dims: number): Float32Array {
  const copy = new Uint8Array(b.byteLength)
  copy.set(b)
  const f = new Float32Array(copy.buffer, 0, Math.floor(copy.byteLength / 4))
  return f.length === dims ? f : new Float32Array(0)
}

export function putEmbedding(db: DrizzleDB, itemId: string, modelKey: string, vec: Float32Array, docHash: string): void {
  db.run(sql`INSERT INTO intel_embeddings (media_item_id, model_key, dims, vec, doc_hash, created_at)
    VALUES (${itemId}, ${modelKey}, ${vec.length}, ${toBlob(vec)}, ${docHash}, ${new Date().toISOString()})
    ON CONFLICT(media_item_id, model_key) DO UPDATE SET dims = excluded.dims, vec = excluded.vec, doc_hash = excluded.doc_hash, created_at = excluded.created_at`)
}

export function getEmbedding(db: DrizzleDB, itemId: string, modelKey: string, dims: number): Float32Array | null {
  const row = db.get<{ vec: Buffer }>(sql`SELECT vec FROM intel_embeddings WHERE media_item_id = ${itemId} AND model_key = ${modelKey}`)
  if (!row) return null
  const v = fromBlob(row.vec, dims)
  return v.length ? v : null
}

export function dot(a: Float32Array, b: Float32Array): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

export interface NearestHit { mediaItemId: string; score: number }

export interface NearestOptions {
  scope: Scope
  /** Extra predicates on alias `mi` (genre, year, …) applied while scanning. */
  filters?: SQL[]
  k: number
  /** Items never returned (e.g. the seed and its copies). */
  exclude?: ReadonlySet<string>
  signal?: AbortSignal
  minScore?: number
}

export async function scopedNearest(db: DrizzleDB, q: Float32Array, modelKey: string, opts: NearestOptions): Promise<NearestHit[]> {
  const filterSql = opts.filters?.length ? sql` AND ${sql.join(opts.filters, sql` AND `)}` : sql``
  const top: NearestHit[] = []
  const worse = (a: NearestHit, b: NearestHit) => a.score < b.score || (a.score === b.score && a.mediaItemId > b.mediaItemId)
  let last = ''
  for (;;) {
    if (opts.signal?.aborted) throw new ProviderError('cancelled', 'Cancelled')
    const rows = db.all<{ id: string; vec: Buffer }>(sql`
      SELECT e.media_item_id AS id, e.vec AS vec
      FROM intel_embeddings e JOIN media_items mi ON mi.id = e.media_item_id
      WHERE e.model_key = ${modelKey} AND e.media_item_id > ${last} AND ${scopeSql(opts.scope)} AND ${intelKindsSql}${filterSql}
      ORDER BY e.media_item_id LIMIT ${CHUNK}
    `)
    if (rows.length === 0) break
    for (const r of rows) {
      if (opts.exclude?.has(r.id)) continue
      const v = fromBlob(r.vec, q.length)
      if (v.length === 0) continue
      const hit = { mediaItemId: r.id, score: dot(q, v) }
      if (!Number.isFinite(hit.score)) continue // a corrupt or pre-sanitation vector must never enter a ranking
      if (opts.minScore !== undefined && hit.score < opts.minScore) continue
      if (top.length < opts.k) { top.push(hit); top.sort((a, b) => (worse(a, b) ? 1 : -1)) }
      else if (worse(top[top.length - 1], hit)) { top[top.length - 1] = hit; top.sort((a, b) => (worse(a, b) ? 1 : -1)) }
    }
    last = rows[rows.length - 1].id
    if (rows.length < CHUNK) break
    await yieldLoop()
  }
  return top
}
