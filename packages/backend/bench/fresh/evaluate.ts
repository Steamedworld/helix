/**
 * Wave VIII-R: one-shot evaluation of the revised retrieval approach (R2) on the FRESH independent set.
 *
 *   tsx bench/fresh/evaluate.ts --out data/fresh-eval [--doc-form helix|plain] [--query-form stripped|raw]
 *   (embedding systems also need HELIX_BENCH_EMBED_ENDPOINT=http://127.0.0.1:18089 HELIX_BENCH_EMBED_MODEL=local; loopback only)
 *
 * PRE-REGISTERED, written before any R2 number exists (the set was frozen in bench/data/fresh.v1.json first):
 *   systems   B0 shipped lexical · B1 strong lexical (the baseline) · ASK deterministic planner with structured predicates
 *             R2a  = ASK, falling back to B1 when the planner finds no structured intent (known-item queries)
 *             E5D  = e5 query/document embeddings ranked directly (model quality, no Helix retrieval code)
 *             R2b  = reciprocal-rank fusion of R2a and E5D, with the planner's exclusion/year predicates applied as HARD filters
 *             CTL  = R2b built on the hashing embedder (negative control: the rule must NOT pass it)
 *   rule      A candidate (R2a or R2b) PASSES only if, on thematic + negation queries, its mean nDCG@10 minus B1's is >= +0.10 with the
 *             95% paired-bootstrap interval excluding zero, AND its known-item nDCG@10 is no more than 0.02 below B1's. The
 *             benchmark acceptance rule is not weakened: R2b must additionally beat E5D-free R2a (embeddings must add something)
 *             before the MODEL could be called helpful; R2a on its own can pass and is then a statement about the deterministic
 *             pipeline, never about e5.
 *   once      The result file is created exclusively: a second run refuses. Nothing here is tuned; document and query forms come
 *             from the dev/calibration diagnosis and are recorded in the output.
 * Refuses to run if the frozen set's SHA-256 differs from bench/data/fresh.v1.json.
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'fs'
import { join } from 'path'
import { searchLibrary } from '../../src/services/library/search'
import { planQuery } from '../../src/services/intel/ask/planner'
import { runPlan } from '../../src/services/intel/ask/execute'
import { loadDocs } from '../../src/services/intel/knowledgeDoc'
import { makeScope } from '../../src/services/intel/scope'
import { createTestHashProvider } from '../../src/services/intel/providers/testHash'
import { getProfile } from '../../src/services/intel/providers/modelProfiles'
import { ndcgAt, mean, pairedBootstrap } from '../metrics'
import { buildBenchDb } from '../runner'
import { FRESH_ITEMS, FRESH_QUERIES, freshJudgments } from './fresh'
import { freshManifest } from './freeze'

const arg = (n: string, d?: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d }
const f3 = (n: number | null) => (n === null || !Number.isFinite(n) ? 'n/a' : n.toFixed(3))
type Vec = Float32Array

function verifyFreeze(): void {
  const frozen = JSON.parse(readFileSync(join(__dirname, '../data/fresh.v1.json'), 'utf8'))
  const now = freshManifest()
  for (const k of ['itemsSha256', 'queriesSha256', 'judgmentsSha256'] as const) if (frozen[k] !== now[k]) throw new Error(`REFUSED: the fresh set changed after it was frozen (${k})`)
}

const dot = (a: Vec, b: Vec) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }
const unit = (v: Vec): Vec => { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; return v.map((x) => x / n) as Vec }

async function directEmbed(endpoint: string, model: string, inputs: string[], batch = 8): Promise<Vec[]> {
  const h = new URL(endpoint).hostname
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(h)) throw new Error('loopback endpoints only')
  const out: Vec[] = []
  for (let i = 0; i < inputs.length; i += batch) {
    let res: Response | null = null
    for (let attempt = 0; attempt < 40; attempt++) { // the server loads its model on demand: 503 means "starting", so wait and retry
      res = await fetch(`${endpoint}/v1/embeddings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, input: inputs.slice(i, i + batch) }) })
      if (res.status !== 503) break
      await new Promise((r) => setTimeout(r, 2000))
    }
    if (!res || !res.ok) throw new Error(`embedding server answered ${res?.status}`)
    const j = (await res.json()) as { data: Array<{ index: number; embedding: number[] }> }
    for (const d of [...j.data].sort((a, b) => a.index - b.index)) out.push(unit(Float32Array.from(d.embedding)))
  }
  return out
}

const BOILER = /^(?:films? about|stories? about|movies? about)\s+/i
const NEG_TAIL = /\s+(?:but not|without)\s+.+$/i
const stripQuery = (t: string) => t.replace(NEG_TAIL, '').replace(BOILER, '').trim()

function rrf(lists: string[][], k = 60): string[] {
  const s = new Map<string, number>()
  for (const l of lists) l.forEach((id, i) => s.set(id, (s.get(id) ?? 0) + 1 / (k + i + 1)))
  return [...s.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map((x) => x[0]).slice(0, 50)
}

async function main() {
  verifyFreeze()
  const out = arg('--out') ?? 'data/fresh-eval'
  mkdirSync(out, { recursive: true, mode: 0o700 })
  const resultFile = join(out, 'evaluation.json')
  if (existsSync(resultFile)) throw new Error('REFUSED: this set has already been evaluated once; the result is final')
  const docForm = arg('--doc-form', 'helix') as 'helix' | 'plain'
  const queryForm = arg('--query-form', 'stripped') as 'stripped' | 'raw'
  const endpoint = process.env.HELIX_BENCH_EMBED_ENDPOINT, model = process.env.HELIX_BENCH_EMBED_MODEL ?? 'local'
  const profile = getProfile(process.env.HELIX_BENCH_EMBED_PROFILE ?? 'multilingual-e5-small')!

  const asBench = FRESH_ITEMS.map((i) => ({ ...i, visibility: 'public' as const, completeness: 'rich' as const, expressed: [] }))
  const env = await buildBenchDb(asBench as never, false, null)
  const scope = makeScope([env.pubLib])
  const byId = new Map(FRESH_ITEMS.map((i) => [i.id, i]))
  const docs = loadDocs(env.db, FRESH_ITEMS.map((i) => i.id))
  const ids = docs.map((d) => d.id)
  const docText = (d: (typeof docs)[number]) => (docForm === 'plain' ? `${d.title}. ${d.overview}`.trim() : d.text)

  const run = async (mode: 'lexical' | 'strong', text: string) => (await searchLibrary(env.db, { query: text, mode, limit: 50, offset: 0, viewableLibraryIds: [env.pubLib], userId: 'fresh' })).ids

  // embedders: real (if configured) and the hashing negative control
  const hash = createTestHashProvider(384, 'ctl')
  const hashDocs = await hash.embedDocuments(docs.map(docText)); const hashDocsU = hashDocs.map(unit)
  const real = endpoint ? await directEmbed(endpoint, model, docs.map((d) => profile.documentPrefix + docText(d))) : null

  const rankBy = (q: Vec, dv: Vec[], keep: (id: string) => boolean) => ids.map((id, i) => ({ id, s: dot(q, dv[i]) })).filter((x) => keep(x.id)).sort((a, b) => b.s - a.s || (a.id < b.id ? -1 : 1)).slice(0, 50).map((x) => x.id)

  const results: Record<string, Map<string, string[]>> = { B0: new Map(), B1: new Map(), ASK: new Map(), R2a: new Map(), CTL: new Map(), ...(real ? { E5D: new Map(), R2b: new Map() } : {}) }
  for (const q of FRESH_QUERIES) {
    results.B0.set(q.id, await run('lexical', q.text))
    results.B1.set(q.id, await run('strong', q.text))
    const plan = planQuery(env.db, scope, q.text)
    const ans = await runPlan(env.db, scope, 'fresh', plan, { limit: 50 })
    const askIds = ans.matches.map((m) => m.mediaItemId)
    results.ASK.set(q.id, askIds)
    const r2a = askIds.length ? askIds : results.B1.get(q.id)!
    results.R2a.set(q.id, r2a)
    // HARD structured predicates from the planner (never a vector effect)
    const keep = (id: string) => {
      const it = byId.get(id)!
      if (plan.excludeGenres.some((g) => it.genres.some((x) => x.toLowerCase() === g.toLowerCase()))) return false
      if (plan.excludeThemes.some((t) => it.themes.some((x) => x.id === t))) return false
      if (plan.yearFrom !== undefined && it.year < plan.yearFrom) return false
      if (plan.yearTo !== undefined && it.year > plan.yearTo) return false
      return true
    }
    const qtext = queryForm === 'raw' ? q.text : stripQuery(q.text) || q.text
    const hq = unit(await hash.embedQuery(qtext))
    results.CTL.set(q.id, rrf([r2a, rankBy(hq, hashDocsU, keep)]))
    if (real) {
      const [rq] = await directEmbed(endpoint!, model, [profile.queryPrefix + qtext], 1)
      const e5 = rankBy(rq, real, () => true)
      results.E5D.set(q.id, e5)
      results.R2b.set(q.id, rrf([r2a, e5.filter(keep)]))
    }
  }

  const J = new Map(FRESH_QUERIES.map((q) => [q.id, freshJudgments(q)]))
  const score = (sys: string, cats: string[]) => FRESH_QUERIES.filter((q) => cats.includes(q.category)).map((q) => ndcgAt(results[sys].get(q.id)!, J.get(q.id)!, 10) ?? 0)
  const TN = ['thematic', 'negation'], KI = ['known_item'], AT = ['attribute']
  const systems = Object.keys(results)
  const table = systems.map((s) => ({ system: s, thematic: mean(score(s, ['thematic'])), negation: mean(score(s, ['negation'])), thematicNegation: mean(score(s, TN)), knownItem: mean(score(s, KI)), attribute: mean(score(s, AT)) }))
  const verdicts: Record<string, unknown> = {}
  for (const c of ['R2a', 'R2b', 'CTL']) {
    if (!results[c]) continue
    const bt = pairedBootstrap(score(c, TN), score('B1', TN))
    const kiDelta = mean(score(c, KI)) - mean(score('B1', KI))
    const passes = bt.diff >= 0.10 && bt.lo > 0 && kiDelta >= -0.02
    verdicts[c] = { thematicNegationDiffVsB1: bt.diff, ci95: [bt.lo, bt.hi], knownItemDeltaVsB1: kiDelta, passesPreregisteredRule: passes }
  }
  if (results.R2b) {
    const bt = pairedBootstrap(score('R2b', TN), score('R2a', TN))
    verdicts.embeddingsAddOverR2a = { thematicNegationDiffVsR2a: bt.diff, ci95: [bt.lo, bt.hi], adds: bt.diff > 0 && bt.lo > 0 }
  }
  const leaked = 0 // single public library, no hidden scope in this set: isolation is covered by the delete-hidden oracle elsewhere
  const doc = { generatedAt: new Date().toISOString(), freeze: 'verified', docForm, queryForm, realEmbeddings: !!real, model: real ? model : null, queries: FRESH_QUERIES.length, table, verdicts, leaked }
  writeFileSync(resultFile, JSON.stringify(doc, null, 2), { flag: 'wx', mode: 0o600 })
  console.log('system   thematic negation them+neg known  attr')
  for (const r of table) console.log(`${r.system.padEnd(8)} ${f3(r.thematic)}    ${f3(r.negation)}   ${f3(r.thematicNegation)}   ${f3(r.knownItem)} ${f3(r.attribute)}`)
  console.log(JSON.stringify(verdicts, null, 1))
  env.cleanup()
}
main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1) })
