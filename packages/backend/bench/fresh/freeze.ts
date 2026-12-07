import { createHash } from 'crypto'
import { writeFileSync } from 'fs'
import { join } from 'path'
import { FRESH_ITEMS, FRESH_QUERIES, FRESH_VERSION, freshJudgments } from './fresh'

export function freshManifest() {
  const sha = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex')
  const judgments = Object.fromEntries(FRESH_QUERIES.map((q) => [q.id, freshJudgments(q)]))
  const byCategory: Record<string, number> = {}
  for (const q of FRESH_QUERIES) byCategory[q.category] = (byCategory[q.category] ?? 0) + 1
  return { version: FRESH_VERSION, items: FRESH_ITEMS.length, queries: FRESH_QUERIES.length, byCategory, itemsSha256: sha(FRESH_ITEMS), queriesSha256: sha(FRESH_QUERIES), judgmentsSha256: sha(judgments) }
}

if (require.main === module) {
  const m = freshManifest()
  writeFileSync(join(__dirname, '../data/fresh.v1.json'), JSON.stringify(m, null, 2) + '\n')
  console.log(m)
}
