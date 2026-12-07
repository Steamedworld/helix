/**
 * Wave VIII final E5 evaluation — the SECOND independent frozen set ("final-v1").
 *
 * Authorship is separated from the planner: bench/final/finalSet.data.ts was written by an author who was instructed not to
 * open the planner, its theme taxonomy or lexicon, or any earlier benchmark set, and who used their own topic vocabulary.
 * Nothing here is shared with the held-out (frozen.v1) or fresh (fresh.v1) sets, which are not reused.
 *
 * Judgments are derived ONLY from the authored labels and the constraints each query states, never from any system.
 * The set is frozen by SHA-256 in bench/data/final.v1.json, committed before the evaluator or the fusion path existed.
 */
import { createHash } from 'crypto'
import { FINAL_ITEMS, FINAL_QUERIES, type FinalItem, type FinalQuery } from './finalSet.data'

export { FINAL_ITEMS, FINAL_QUERIES }
export type { FinalItem, FinalQuery }
export const FINAL_VERSION = 'final-v1'

export function finalJudgments(q: FinalQuery, items: readonly FinalItem[] = FINAL_ITEMS): Record<string, number> {
  const visible = items.filter((i) => !i.hidden)
  if (q.category === 'known_item') return q.target ? { [q.target]: 3 } : {}
  if (q.category === 'relationship' || q.category === 'ambiguous') {
    const out: Record<string, number> = {}
    for (const id of q.relevant ?? []) if (id !== q.similarTo && visible.some((i) => i.id === id)) out[id] = 3
    return out
  }
  const j: Record<string, number> = {}
  for (const it of visible) {
    const t = it.topics.find((x) => x.id === q.topic)
    if (!t) continue
    if (q.excludeGenre && it.genres.some((g) => g.toLowerCase() === q.excludeGenre!.toLowerCase())) continue
    if (q.excludeTopic && it.topics.some((x) => x.id === q.excludeTopic)) continue
    if (q.yearFrom !== undefined && it.year < q.yearFrom) continue
    if (q.yearTo !== undefined && it.year > q.yearTo) continue
    if (q.maxRuntimeMin !== undefined && (it.runtimeMin === null || it.runtimeMin > q.maxRuntimeMin)) continue
    j[it.id] = t.primary ? 3 : 2
  }
  return j
}

export function finalManifest() {
  const sha = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex')
  const judgments = Object.fromEntries(FINAL_QUERIES.map((q) => [q.id, finalJudgments(q)]))
  const byCategory: Record<string, number> = {}
  for (const q of FINAL_QUERIES) byCategory[q.category] = (byCategory[q.category] ?? 0) + 1
  return { version: FINAL_VERSION, items: FINAL_ITEMS.length, hiddenItems: FINAL_ITEMS.filter((i) => i.hidden).length, sparseItems: FINAL_ITEMS.filter((i) => !i.overview).length, queries: FINAL_QUERIES.length, byCategory, itemsSha256: sha(FINAL_ITEMS), queriesSha256: sha(FINAL_QUERIES), judgmentsSha256: sha(judgments) }
}

if (require.main === module) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { writeFileSync } = require('fs') as typeof import('fs')
  const m = finalManifest()
  writeFileSync(require('path').join(__dirname, '../data/final.v1.json'), JSON.stringify(m, null, 2) + '\n')
  console.log(m)
}
