import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { getEmbedding, scopedNearest } from './embeddingStore'
import { getIntelRuntime } from './runtime'
import { intelKindsSql, scopeSql, inList, type Scope } from './scope'
import { allCopiesOf } from '../library/unify'

export interface SimilarHit {
  mediaItemId: string
  score: number
  method: 'meaning' | 'metadata'
  /** Shared catalog facts (only ever from items the viewer can see). */
  shared?: { genres: string[]; people: string[] }
}

/** Similar titles within the viewer's scope. Returns null when the seed itself is not visible. */
export async function similarTitles(db: DrizzleDB, scope: Scope, seedId: string, k: number, signal?: AbortSignal): Promise<SimilarHit[] | null> {
  const seed = db.get<{ id: string; kind: string }>(sql`SELECT mi.id, mi.kind FROM media_items mi WHERE mi.id = ${seedId} AND ${scopeSql(scope)}`)
  if (!seed) return null
  const copies = allCopiesOf(db, [seedId], scope.ids === null ? null : [...scope.ids])
  const rt = getIntelRuntime(db)
  const p = rt.provider
  if (p && rt.semanticAvailable) {
    const v = getEmbedding(db, seedId, p.modelKey, p.dims)
    if (v) {
      const hits = await scopedNearest(db, v, p.modelKey, { scope, k, exclude: copies, signal })
      return hits.map((h) => ({ mediaItemId: h.mediaItemId, score: Math.round(h.score * 1000) / 1000, method: 'meaning' as const }))
    }
  }
  return metadataSimilar(db, scope, seedId, k, copies)
}

function features(db: DrizzleDB, ids: string[]): Map<string, { genres: Set<string>; people: Set<string> }> {
  const out = new Map<string, { genres: Set<string>; people: Set<string> }>()
  const get = (id: string) => { let f = out.get(id); if (!f) { f = { genres: new Set(), people: new Set() }; out.set(id, f) } return f }
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500)
    for (const g of db.all<{ id: string; v: string }>(sql`SELECT media_item_id AS id, genre AS v FROM media_genres WHERE media_item_id IN (${inList(chunk)})`)) get(g.id).genres.add(g.v)
    for (const p of db.all<{ id: string; v: string }>(sql`SELECT media_item_id AS id, name AS v FROM media_people WHERE media_item_id IN (${inList(chunk)}) AND role IN ('director','creator','writer') `)) get(p.id).people.add(p.v)
  }
  return out
}

/** Deterministic no-model fallback: shared genres and key credits, inside the scope. */
function metadataSimilar(db: DrizzleDB, scope: Scope, seedId: string, k: number, exclude: Set<string>): SimilarHit[] {
  const seed = features(db, [seedId]).get(seedId)
  if (!seed || (seed.genres.size === 0 && seed.people.size === 0)) return []
  const genreList = [...seed.genres]
  const peopleList = [...seed.people]
  const clauses = []
  if (genreList.length) clauses.push(sql`EXISTS (SELECT 1 FROM media_genres g WHERE g.media_item_id = mi.id AND g.genre IN (${inList(genreList)}))`)
  if (peopleList.length) clauses.push(sql`EXISTS (SELECT 1 FROM media_people p WHERE p.media_item_id = mi.id AND p.name IN (${inList(peopleList)}) AND p.role IN ('director','creator','writer'))`)
  const cands = db.all<{ id: string }>(sql`
    SELECT mi.id FROM media_items mi WHERE ${scopeSql(scope)} AND ${intelKindsSql} AND (${sql.join(clauses, sql` OR `)}) ORDER BY mi.id LIMIT 3000`).map((r) => r.id).filter((id) => !exclude.has(id))
  const f = features(db, cands)
  const hits: SimilarHit[] = []
  for (const id of cands) {
    const c = f.get(id)
    if (!c) continue
    const sharedG = [...c.genres].filter((g) => seed.genres.has(g)).sort()
    const sharedP = [...c.people].filter((p) => seed.people.has(p)).sort()
    const union = new Set([...c.genres, ...seed.genres]).size || 1
    const score = sharedG.length / union + 2 * sharedP.length
    if (score > 0) hits.push({ mediaItemId: id, score: Math.round(score * 1000) / 1000, method: 'metadata', shared: { genres: sharedG, people: sharedP } })
  }
  hits.sort((a, b) => b.score - a.score || (a.mediaItemId < b.mediaItemId ? -1 : 1))
  return hits.slice(0, k)
}
