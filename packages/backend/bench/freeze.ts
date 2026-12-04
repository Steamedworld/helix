import { createHash } from 'crypto'
import { writeFileSync } from 'fs'
import { join } from 'path'
import { generateCorpus, CORPUS_VERSION } from './corpus'
import { generateQueries, QUERY_SET_VERSION } from './queries'

export function frozenManifest() {
  const corpus = generateCorpus()
  const queries = generateQueries(corpus)
  const sha = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex')
  const bySplit: Record<string, number> = {}
  const byCategory: Record<string, number> = {}
  for (const q of queries) { bySplit[q.split] = (bySplit[q.split] ?? 0) + 1; byCategory[q.category] = (byCategory[q.category] ?? 0) + 1 }
  return { corpusVersion: CORPUS_VERSION, queryVersion: QUERY_SET_VERSION, items: corpus.length, queries: queries.length, bySplit, byCategory, corpusSha256: sha(corpus), queriesSha256: sha(queries), queriesJson: queries }
}

if (require.main === module) {
  const m = frozenManifest()
  const { queriesJson, ...manifest } = m
  writeFileSync(join(__dirname, 'data/frozen.v1.json'), JSON.stringify(manifest, null, 2) + '\n')
  writeFileSync(join(__dirname, 'data/queries.v1.json'), JSON.stringify(queriesJson, null, 1) + '\n')
  console.log(manifest)
}
