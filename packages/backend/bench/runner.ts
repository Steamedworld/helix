import { mkdtempSync, rmSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { sql } from 'drizzle-orm'
import { createDb } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'
import { bootstrap } from '../src/bootstrap'
import { libraries } from '../src/db/schema'
import { seedItems } from '../tests/helpers/intelFixtures'
import { rebuildSearchIndex } from '../src/services/library/searchIndex'
import { searchLibrary } from '../src/services/library/search'
import { getIntelRuntime } from '../src/services/intel/runtime'
import { similarTitles } from '../src/services/intel/similar'
import { makeScope } from '../src/services/intel/scope'
import { createTestHashProvider } from '../src/services/intel/providers/testHash'
import { createHttpEmbeddingProvider } from '../src/services/intel/providers/httpEmbedding'
import { getProfile } from '../src/services/intel/providers/modelProfiles'
import type { EmbeddingProvider } from '../src/services/intel/providers/types'
import { generateCorpus, CORPUS_VERSION, type BenchItem } from './corpus'
import { generateQueries, QUERY_SET_VERSION, THEMATIC_CATEGORIES, KNOWN_ITEM_CATEGORIES, type BenchQuery, type Category } from './queries'
import { ndcgAt, recallAt, reciprocalRank, successAt1, mean, percentile, pairedBootstrap, kendallTau } from './metrics'

export type SystemId = 'B0' | 'B1' | 'semantic' | 'hybrid'
export type ProviderKind = 'none' | 'plumbing-test-hash' | 'real'

export interface BenchEnv {
  db: ReturnType<typeof createDb>
  dir: string
  pubLib: string
  hiddenLib: string | null
  items: BenchItem[]
  indexMs: number
  rssDeltaMb: number
  dbMb: number
  cleanup(): void
}

const SEED_LIB = (db: BenchEnv['db'], nodeId: string, id: string, name: string, dir: string) => {
  const now = new Date().toISOString()
  db.insert(libraries).values({ id, node_id: nodeId, name, kind: 'movies', root_path: join(dir, name), scan_status: 'idle', created_at: now, updated_at: now }).run()
}

export async function buildBenchDb(items: BenchItem[], includeHidden: boolean, provider: EmbeddingProvider | null): Promise<BenchEnv> {
  const dir = mkdtempSync(join(tmpdir(), 'helix-bench-'))
  const db = createDb(join(dir, 'bench.db'))
  runMigrations(db, join(__dirname, '../drizzle'))
  const nodeId = await bootstrap(db, dir)
  const pubLib = 'lib-public'
  const hiddenLib = includeHidden ? 'lib-hidden' : null
  SEED_LIB(db, nodeId, pubLib, 'Public', dir)
  if (hiddenLib) SEED_LIB(db, nodeId, hiddenLib, 'Private', dir)
  const rssBefore = process.memoryUsage().rss
  const subset = items.filter((i) => includeHidden || i.visibility === 'public')
  seedItems(db, subset.map((i) => ({ id: i.id, library: i.visibility === 'public' ? pubLib : (hiddenLib as string), title: i.title, original: i.original, year: i.year, overview: i.overview, kind: i.kind, genres: i.genres, directors: i.directors, cast: i.cast })))
  rebuildSearchIndex(db)
  const t0 = Date.now()
  const rt = getIntelRuntime(db)
  rt.pauseMs = 0
  if (provider) { rt.setProviderForTests(provider); await rt.tick() }
  const indexMs = Date.now() - t0
  const rssDeltaMb = (process.memoryUsage().rss - rssBefore) / 1048576
  const dbMb = statSync(join(dir, 'bench.db')).size / 1048576
  return { db, dir, pubLib, hiddenLib, items: subset, indexMs, rssDeltaMb, dbMb, cleanup: () => { getIntelRuntime(db).stop(); rmSync(dir, { recursive: true, force: true }) } }
}

export interface RunResult { ids: string[]; ms: number }

export async function runQuery(env: BenchEnv, system: SystemId, q: BenchQuery): Promise<RunResult> {
  const t0 = performance.now()
  let ids: string[]
  if (q.category === 'similar') {
    const hits = await similarTitles(env.db, makeScope([env.pubLib]), q.seedId as string, 50)
    ids = (hits ?? []).map((h) => h.mediaItemId)
    if (system === 'B0' || system === 'B1') { // metadata-only similarity is the baseline (provider off)
      const rt = getIntelRuntime(env.db)
      const keep = rt.settings
      rt.settings = { ...keep, enabled: false }
      const base = await similarTitles(env.db, makeScope([env.pubLib]), q.seedId as string, 50)
      rt.settings = keep
      ids = (base ?? []).map((h) => h.mediaItemId)
    }
  } else {
    const mode = system === 'B0' ? 'lexical' : system === 'B1' ? 'strong' : system
    const r = await searchLibrary(env.db, { query: q.text, mode, limit: 50, offset: 0, viewableLibraryIds: [env.pubLib], userId: 'bench' })
    ids = r.ids
  }
  return { ids, ms: performance.now() - t0 }
}

export interface QueryScore { id: string; category: Category; lang: string; split: string; ndcg: number | null; recall50: number | null; rr: number | null; s1: number | null; ms: number; leaked: number }

export async function scoreSystem(env: BenchEnv, system: SystemId, queries: BenchQuery[]): Promise<QueryScore[]> {
  const hidden = new Set(env.items.filter((i) => i.visibility === 'hidden').map((i) => i.id))
  const out: QueryScore[] = []
  for (const q of queries) {
    const r = await runQuery(env, system, q)
    out.push({ id: q.id, category: q.category, lang: q.lang, split: q.split, ndcg: ndcgAt(r.ids, q.judgments, 10), recall50: recallAt(r.ids, q.judgments, 50), rr: reciprocalRank(r.ids, q.judgments), s1: successAt1(r.ids, q.judgments), ms: r.ms, leaked: r.ids.filter((id) => hidden.has(id)).length })
  }
  return out
}

const avg = (xs: Array<number | null>): number => mean(xs.filter((x): x is number => x !== null))

export function summarise(scores: QueryScore[], by: (s: QueryScore) => string): Record<string, { n: number; ndcg10: number; recall50: number; mrr: number; success1: number }> {
  const groups = new Map<string, QueryScore[]>()
  for (const s of scores) groups.set(by(s), [...(groups.get(by(s)) ?? []), s])
  const out: Record<string, { n: number; ndcg10: number; recall50: number; mrr: number; success1: number }> = {}
  for (const [k, v] of [...groups.entries()].sort()) out[k] = { n: v.length, ndcg10: avg(v.map((s) => s.ndcg)), recall50: avg(v.map((s) => s.recall50)), mrr: avg(v.map((s) => s.rr)), success1: avg(v.map((s) => s.s1)) }
  return out
}

/** Delete-hidden oracle: every search output over the public scope must be identical with hidden items physically absent. */
export async function oracle(withHidden: BenchEnv, without: BenchEnv, systems: SystemId[], queries: BenchQuery[]) {
  const rows: Array<{ system: SystemId; queries: number; exactMatches: number; setEqual: number; meanTau: number; mismatches: string[] }> = []
  for (const system of systems) {
    let exact = 0, setEq = 0, n = 0
    const taus: number[] = []
    const bad: string[] = []
    for (const q of queries) {
      const a = (await runQuery(withHidden, system, q)).ids
      const b = (await runQuery(without, system, q)).ids
      n++
      if (a.length === b.length && a.every((x, i) => x === b[i])) exact++
      else if (bad.length < 5) bad.push(q.id)
      if (new Set(a).size === new Set(b).size && a.every((x) => b.includes(x))) setEq++
      taus.push(kendallTau(a, b))
    }
    rows.push({ system, queries: n, exactMatches: exact, setEqual: setEq, meanTau: mean(taus), mismatches: bad })
  }
  return rows
}

export interface BenchReport {
  corpusVersion: string
  queryVersion: string
  provider: { kind: ProviderKind; modelKey: string | null; note: string }
  counts: { items: number; hidden: number; queries: number; bySplit: Record<string, number> }
  systems: Record<string, { overall: ReturnType<typeof summarise>; byCategory: ReturnType<typeof summarise>; byLang: ReturnType<typeof summarise>; latencyMs: { p50: number; p95: number }; leakedHidden: number }>
  calibration: { chosenSemanticWeight: number | null; tried: Record<string, number> }
  heldoutDecision: { status: 'NOT_RUN' | 'PLUMBING_ONLY' | 'ELIGIBLE' | 'NOT_ELIGIBLE'; thematicDelta?: { diff: number; lo: number; hi: number }; knownItemDelta?: number; rule: string }
  oracle: Awaited<ReturnType<typeof oracle>> | null
  resources: { indexMs: number; rssDeltaMb: number; dbMb: number }
  recallByCompleteness: Record<string, number>
  failures: string[]
}

export const DECISION_RULE = 'heldout thematic+negation nDCG@10: hybrid minus B1 >= +0.10 absolute with paired-bootstrap 95% CI excluding 0; heldout known-item nDCG@10 regression <= 0.02'

export async function runBenchmark(opts: { provider: ProviderKind; embedder?: EmbeddingProvider; onlySplits?: Array<'dev' | 'calibration' | 'heldout'> }): Promise<BenchReport> {
  const items = generateCorpus()
  const all = generateQueries(items)
  const queries = opts.onlySplits ? all.filter((q) => opts.onlySplits!.includes(q.split)) : all
  const provider = opts.provider === 'none' ? null : (opts.embedder as EmbeddingProvider)
  const env = await buildBenchDb(items, true, provider)
  const clean = await buildBenchDb(items, false, provider)
  try {
    const systems: SystemId[] = provider ? ['B0', 'B1', 'semantic', 'hybrid'] : ['B0', 'B1']
    const scoresBy: Partial<Record<SystemId, QueryScore[]>> = {}
    const cal: Record<string, number> = {}
    let chosen: number | null = null
    if (provider) {
      // Calibration: choose the fusion weight on the calibration split only.
      const rt = getIntelRuntime(env.db)
      const calQ = queries.filter((q) => q.split === 'calibration' && THEMATIC_CATEGORIES.includes(q.category))
      let best = -1
      for (const w of [0.5, 1, 2, 4]) {
        rt.settings = { ...rt.settings, semanticWeight: w }
        const s = avg((await scoreSystem(env, 'hybrid', calQ)).map((x) => x.ndcg))
        cal[String(w)] = s
        if (s > best) { best = s; chosen = w }
      }
      rt.settings = { ...rt.settings, semanticWeight: chosen as number }
      getIntelRuntime(clean.db).settings = { ...getIntelRuntime(clean.db).settings, semanticWeight: chosen as number }
    }
    for (const s of systems) scoresBy[s] = await scoreSystem(env, s, queries)
    const report: BenchReport = {
      corpusVersion: CORPUS_VERSION, queryVersion: QUERY_SET_VERSION,
      provider: opts.provider === 'real'
        ? { kind: 'real', modelKey: provider!.modelKey, note: 'real model artifact' }
        : opts.provider === 'plumbing-test-hash'
          ? { kind: 'plumbing-test-hash', modelKey: provider!.modelKey, note: 'PLUMBING ONLY: hashed n-grams have no semantic understanding; these numbers are not evidence of semantic quality' }
          : { kind: 'none', modelKey: null, note: 'No embedding provider: semantic and hybrid systems are NOT_RUN (real-model performance is BLOCKED until the owner installs a model)' },
      counts: { items: items.length, hidden: items.filter((i) => i.visibility === 'hidden').length, queries: queries.length, bySplit: Object.fromEntries(['dev', 'calibration', 'heldout'].map((s) => [s, queries.filter((q) => q.split === s).length])) },
      systems: {}, calibration: { chosenSemanticWeight: chosen, tried: cal },
      heldoutDecision: { status: 'NOT_RUN', rule: DECISION_RULE }, oracle: null,
      resources: { indexMs: env.indexMs, rssDeltaMb: env.rssDeltaMb, dbMb: env.dbMb }, recallByCompleteness: {}, failures: [],
    }
    for (const s of systems) {
      const sc = scoresBy[s] as QueryScore[]
      report.systems[s] = {
        overall: summarise(sc, () => 'all'), byCategory: summarise(sc, (x) => x.category), byLang: summarise(sc.filter((x) => THEMATIC_CATEGORIES.includes(x.category)), (x) => x.lang),
        latencyMs: { p50: percentile(sc.map((x) => x.ms), 50), p95: percentile(sc.map((x) => x.ms), 95) }, leakedHidden: sc.reduce((a, x) => a + x.leaked, 0),
      }
    }
    // Held-out decision (candidate = hybrid vs the strong lexical baseline B1).
    if (provider) {
      const held = (sc: QueryScore[], cats: Category[]) => sc.filter((x) => x.split === 'heldout' && cats.includes(x.category) && x.ndcg !== null)
      const h = held(scoresBy.hybrid as QueryScore[], THEMATIC_CATEGORIES)
      const b = held(scoresBy.B1 as QueryScore[], THEMATIC_CATEGORIES)
      const thematicDelta = pairedBootstrap(h.map((x) => x.ndcg as number), b.map((x) => x.ndcg as number))
      const kh = held(scoresBy.hybrid as QueryScore[], KNOWN_ITEM_CATEGORIES)
      const kb = held(scoresBy.B1 as QueryScore[], KNOWN_ITEM_CATEGORIES)
      const knownItemDelta = mean(kh.map((x) => x.ndcg as number)) - mean(kb.map((x) => x.ndcg as number))
      const pass = thematicDelta.diff >= 0.10 && thematicDelta.lo > 0 && knownItemDelta >= -0.02
      report.heldoutDecision = { status: opts.provider === 'plumbing-test-hash' ? 'PLUMBING_ONLY' : pass ? 'ELIGIBLE' : 'NOT_ELIGIBLE', thematicDelta, knownItemDelta, rule: DECISION_RULE }
    }
    const searchQs = queries.filter((q) => q.category !== 'similar')
    report.oracle = await oracle(env, clean, systems, searchQs)
    for (const s of systems) for (const x of scoresBy[s] as QueryScore[]) if (x.ndcg === 0 && s !== 'B0' && x.split !== 'dev') report.failures.push(`${s}:${x.id}:${x.category}`)
    // Recall@50 by completeness of the relevant items (hybrid if available, else B1).
    const sys: SystemId = provider ? 'hybrid' : 'B1'
    const byId = new Map(items.map((i) => [i.id, i]))
    const tot: Record<string, number> = {}, hit: Record<string, number> = {}
    for (const q of queries.filter((x) => x.category === 'thematic')) {
      const r = (await runQuery(env, sys, q)).ids
      const top = new Set(r)
      for (const id of Object.keys(q.judgments)) { const c = byId.get(id)!.completeness; tot[c] = (tot[c] ?? 0) + 1; if (top.has(id)) hit[c] = (hit[c] ?? 0) + 1 }
    }
    for (const c of Object.keys(tot)) report.recallByCompleteness[c] = (hit[c] ?? 0) / tot[c]
    return report
  } finally {
    env.cleanup(); clean.cleanup()
  }
}

export async function providerFromEnv(): Promise<{ kind: ProviderKind; embedder?: EmbeddingProvider }> {
  if (process.argv.includes('--plumbing')) return { kind: 'plumbing-test-hash', embedder: createTestHashProvider(64, 'plumbing-test-hash') }
  const endpoint = process.env.HELIX_BENCH_EMBED_ENDPOINT
  const profile = process.env.HELIX_BENCH_EMBED_PROFILE
  const model = process.env.HELIX_BENCH_EMBED_MODEL
  if (endpoint && profile && model && getProfile(profile)) {
    const tmp = createDb(':memory:')
    runMigrations(tmp, join(__dirname, '../drizzle'))
    return { kind: 'real', embedder: createHttpEmbeddingProvider(tmp, getProfile(profile)!, { endpoint, model, modelSha256: process.env.HELIX_BENCH_EMBED_SHA256 }) }
  }
  return { kind: 'none' }
}

export function toMarkdown(r: BenchReport): string {
  const f = (n: number) => (Number.isFinite(n) ? n.toFixed(3) : 'n/a')
  const lines: string[] = [`# Helix discovery benchmark (${r.corpusVersion}, ${r.queryVersion})`, '', `Provider: **${r.provider.kind}** — ${r.provider.note}`, '', `Items ${r.counts.items} (hidden ${r.counts.hidden}), queries ${r.counts.queries} (${JSON.stringify(r.counts.bySplit)})`, '', `Held-out decision: **${r.heldoutDecision.status}**. Rule: ${r.heldoutDecision.rule}`]
  if (r.heldoutDecision.thematicDelta) lines.push(`Thematic delta ${f(r.heldoutDecision.thematicDelta.diff)} [${f(r.heldoutDecision.thematicDelta.lo)}, ${f(r.heldoutDecision.thematicDelta.hi)}]; known-item delta ${f(r.heldoutDecision.knownItemDelta as number)}`)
  lines.push('', '## nDCG@10 by category (all splits)', '', `| category | ${Object.keys(r.systems).join(' | ')} |`, `|---|${Object.keys(r.systems).map(() => '---').join('|')}|`)
  const cats = Object.keys(Object.values(r.systems)[0].byCategory)
  for (const c of cats) lines.push(`| ${c} | ${Object.keys(r.systems).map((s) => f(r.systems[s].byCategory[c]?.ndcg10)).join(' | ')} |`)
  lines.push('', '## Latency (ms, end to end) and leakage', '', '| system | p50 | p95 | hidden items returned |', '|---|---|---|---|')
  for (const [s, v] of Object.entries(r.systems)) lines.push(`| ${s} | ${f(v.latencyMs.p50)} | ${f(v.latencyMs.p95)} | ${v.leakedHidden} |`)
  lines.push('', '## Delete-hidden oracle', '', '| system | queries | identical output | same set | mean Kendall tau |', '|---|---|---|---|---|')
  for (const o of r.oracle ?? []) lines.push(`| ${o.system} | ${o.queries} | ${o.exactMatches} | ${o.setEqual} | ${f(o.meanTau)} |`)
  lines.push('', `Resources: index ${f(r.resources.indexMs)} ms, RSS delta ${f(r.resources.rssDeltaMb)} MB, db ${f(r.resources.dbMb)} MB`, `Recall@50 of relevant items by metadata completeness: ${JSON.stringify(r.recallByCompleteness)}`)
  return lines.join('\n')
}

void sql
