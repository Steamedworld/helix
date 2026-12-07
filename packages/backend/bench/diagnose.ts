/**
 * Wave VIII-R embedding diagnosis (bounded, diagnostic only). NOT the admission benchmark and not a tuning run.
 *
 *   HELIX_BENCH_EMBED_ENDPOINT=http://127.0.0.1:8089 HELIX_BENCH_EMBED_MODEL=local tsx bench/diagnose.ts --out data/diag
 *
 * Rules enforced in code:
 *  - only `dev` and `calibration` queries are ever scored; the frozen `heldout` split is filtered out before anything
 *    is computed, and there is no flag to include it;
 *  - the endpoint must be loopback; nothing is downloaded; nothing leaves the machine;
 *  - the original frozen corpus, queries and admission decision are read, never written.
 *
 * It separates MODEL quality from RETRIEVAL INTEGRATION quality by embedding documents and queries DIRECTLY (own prefixes,
 * own cosine ranking, no Helix store/provider/search) and comparing against the Helix pipeline on the same queries.
 * The hashing embedder is the negative control: a retrieval number that the control matches is not evidence of meaning.
 */
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { createTestHashProvider } from '../src/services/intel/providers/testHash'
import { createHttpEmbeddingProvider } from '../src/services/intel/providers/httpEmbedding'
import { getProfile } from '../src/services/intel/providers/modelProfiles'
import { createDb } from '../src/db/client'
import { runMigrations } from '../src/db/migrate'
import { loadDocs } from '../src/services/intel/knowledgeDoc'
import { searchLibrary } from '../src/services/library/search'
import { generateCorpus, type BenchItem } from './corpus'
import { generateQueries, type BenchQuery } from './queries'
import { THEMES } from './vocab'
import { ndcgAt, mean, recallAt } from './metrics'
import { buildBenchDb } from './runner'

type Vec = Float32Array
interface Embedder { name: string; docs(texts: string[]): Promise<Vec[]>; query(texts: string[]): Promise<Vec[]> }

const THEMATIC = ['thematic', 'negation'] as const
const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined }
const f3 = (n: number) => (Number.isFinite(n) ? n.toFixed(3) : 'n/a')

function loopbackOnly(url: string): void {
  const h = new URL(url).hostname
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(h)) throw new Error('Diagnosis only talks to a loopback endpoint')
}

/** Direct call to the local OpenAI-compatible server: explicit prefixes, no Helix provider, no store. */
function directEmbedder(endpoint: string, model: string, qp: string, dp: string, batch = 16): Embedder {
  loopbackOnly(endpoint)
  const call = async (texts: string[]): Promise<Vec[]> => {
    const out: Vec[] = []
    for (let i = 0; i < texts.length; i += batch) {
      const res = await fetch(`${endpoint}/v1/embeddings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, input: texts.slice(i, i + batch) }) })
      if (!res.ok) throw new Error(`embedding server answered ${res.status}`)
      const j = (await res.json()) as { data: Array<{ index: number; embedding: number[] }> }
      for (const d of [...j.data].sort((a, b) => a.index - b.index)) out.push(Float32Array.from(d.embedding))
    }
    return out
  }
  return { name: `direct:${model}`, docs: (t) => call(t.map((x) => dp + x)), query: (t) => call(t.map((x) => qp + x)) }
}

function hashEmbedder(dims: number): Embedder {
  const p = createTestHashProvider(dims, `hash-${dims}`)
  return { name: `hash-control-${dims}`, docs: (t) => p.embedDocuments(t), query: async (t) => Promise.all(t.map((x) => p.embedQuery(x))) }
}

const dot = (a: Vec, b: Vec): number => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }
function norm(v: Vec): Vec { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; return v.map((x) => x / n) as Vec }

function rank(q: Vec, ids: string[], docs: Vec[], keep: (id: string) => boolean = () => true, k = 50): string[] {
  return ids.map((id, i) => ({ id, s: dot(q, docs[i]) })).filter((x) => keep(x.id)).sort((a, b) => b.s - a.s || (a.id < b.id ? -1 : 1)).slice(0, k).map((x) => x.id)
}

// ---- query forms --------------------------------------------------------------------------------------------------
const BOILERPLATE = /^(?:films? about|a slow story about|historias sobre|histoires de|geschichten über)\s+/i
const NEGATION_TAIL = /\s+but not\s+(.+)$/i
export const stripBoilerplate = (t: string): string => t.replace(NEGATION_TAIL, '').replace(BOILERPLATE, '').trim()
/** Deterministic structured negation: "… but not Drama" becomes an exclusion predicate on the genre field, never a vector effect. */
export function structuredNegation(t: string): { text: string; excludeGenres: string[] } {
  const m = NEGATION_TAIL.exec(t)
  return { text: t.replace(NEGATION_TAIL, '').trim(), excludeGenres: m ? [m[1].trim().toLowerCase()] : [] }
}

// ---- document compositions ----------------------------------------------------------------------------------------
interface Doc { id: string; text: string; title: string; year: number | null; overview: string; genres: string[]; people: string[] }
type Composition = { id: string; label: string; make: (d: Doc) => string }
const COMPOSITIONS: Composition[] = [
  { id: 'C0', label: 'Helix knowledge document as shipped (title, year, kind, genres, credits, cast, overview)', make: (d) => d.text },
  { id: 'C1', label: 'overview only', make: (d) => d.overview || d.title },
  { id: 'C2', label: 'overview + genres', make: (d) => [d.overview, d.genres.length ? `Genres: ${d.genres.join(', ')}.` : ''].filter(Boolean).join(' ') || d.title },
  { id: 'C3', label: 'title + overview', make: (d) => `${d.title}. ${d.overview}`.trim() },
  { id: 'C4', label: 'C0 without credits and cast (names are noise for themes)', make: (d) => [`${d.title}${d.year ? ` (${d.year})` : ''}.`, d.genres.length ? `Genres: ${d.genres.join(', ')}.` : '', d.overview].filter(Boolean).join(' ') },
]

async function main() {
  const outDir = arg('--out') ?? 'data/diag'
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  const items = generateCorpus().filter((i) => i.visibility === 'public')
  const all = generateQueries(generateCorpus())
  const queries = all.filter((q) => q.split !== 'heldout' && THEMATIC.includes(q.category as never)) // held-out is never read here
  const byCat = (c: string) => queries.filter((q) => q.category === c)

  // Documents exactly as Helix builds them (C0), then the alternatives from the same fields.
  const env = await buildBenchDb(items, false, null)
  const kd = new Map(loadDocs(env.db, items.map((i) => i.id)).map((d) => [d.id, d]))
  const docs: Doc[] = items.map((i) => { const d = kd.get(i.id)!; return { id: i.id, text: d.text, title: d.title, year: d.year, overview: d.overview, genres: d.genres, people: [...d.directors, ...d.cast] } })
  const ids = docs.map((d) => d.id)
  const genresOf = new Map(items.map((i) => [i.id, i.genres.map((g) => g.toLowerCase())]))

  const endpointEarly = process.env.HELIX_BENCH_EMBED_ENDPOINT
  void endpointEarly
  // B1 (strong lexical) on the same dev+calibration queries, for reference.
  const b1 = new Map<string, string[]>()
  for (const q of queries) b1.set(q.id, (await searchLibrary(env.db, { query: q.text, mode: 'strong', limit: 50, offset: 0, viewableLibraryIds: [env.pubLib], userId: 'diag' })).ids)
  const b1Stripped = new Map<string, string[]>()
  for (const q of queries) {
    const s = structuredNegation(q.text)
    const r = (await searchLibrary(env.db, { query: stripBoilerplate(s.text) || s.text, mode: 'strong', limit: 50, offset: 0, viewableLibraryIds: [env.pubLib], userId: 'diag' })).ids
    b1Stripped.set(q.id, r.filter((id) => !s.excludeGenres.some((g) => genresOf.get(id)?.includes(g))))
  }
  const nd = (r: string[], q: BenchQuery) => ndcgAt(r, q.judgments, 10)
  const avg = (qs: BenchQuery[], rk: (q: BenchQuery) => string[]) => mean(qs.map((q) => nd(rk(q), q)).filter((x): x is number => x !== null))

  const report: Record<string, unknown> = {
    note: 'DIAGNOSTIC. dev + calibration queries only; the frozen held-out split was never scored. Not an admission result.',
    counts: { docs: docs.length, queries: queries.length, thematic: byCat('thematic').length, negation: byCat('negation').length },
    b1: { thematic: avg(byCat('thematic'), (q) => b1.get(q.id)!), negation: avg(byCat('negation'), (q) => b1.get(q.id)!), negationWithStructuredExclusion: avg(byCat('negation'), (q) => b1Stripped.get(q.id)!) },
  }
  console.log(`B1 thematic ${f3((report.b1 as any).thematic)}  negation ${f3((report.b1 as any).negation)}  negation+structured exclusion ${f3((report.b1 as any).negationWithStructuredExclusion)}`)

  // Independent verification: dump probe texts for bench/embed-server/direct_check.py and, when its output exists, compare it with the
  // vectors the local server returns for the same texts and with the Helix provider's vectors.
  const probeTexts = [...docs.slice(0, 16).map((d) => `passage: ${d.text}`), ...queries.slice(0, 8).map((q) => `query: ${q.text}`)]
  writeFileSync(join(outDir, 'probes.json'), JSON.stringify({ texts: probeTexts, docs: docs.map((d) => `passage: ${d.text}`) }), { mode: 0o600 })
  if (process.argv.includes('--probes-only')) { env.cleanup(); console.log(`probes written to ${join(outDir, 'probes.json')}`); return }
  const embedders: Embedder[] = [hashEmbedder(384)]
  const endpoint = process.env.HELIX_BENCH_EMBED_ENDPOINT
  const model = process.env.HELIX_BENCH_EMBED_MODEL ?? 'local'
  if (endpoint) embedders.unshift(directEmbedder(endpoint, model, 'query: ', 'passage: '))
  else console.log('No HELIX_BENCH_EMBED_ENDPOINT: running the hash control only (model results NOT_RUN).')

  const matrix: Record<string, Record<string, { thematic: number; negation: number; negationStructured: number }>> = {}
  const overlap: Record<string, unknown> = {}
  for (const e of embedders) {
    matrix[e.name] = {}
    for (const c of COMPOSITIONS) {
      const dv = (await e.docs(docs.map(c.make))).map(norm)
      const forms: Record<string, (q: BenchQuery) => { text: string; keep?: (id: string) => boolean }> = {
        'Q0 raw': (q) => ({ text: q.text }),
        'Q1 boilerplate stripped': (q) => ({ text: stripBoilerplate(q.text) || q.text }),
        'Q2 negation as structured predicate': (q) => { const s = structuredNegation(q.text); return { text: stripBoilerplate(s.text) || s.text, keep: (id) => !s.excludeGenres.some((g) => genresOf.get(id)?.includes(g)) } },
      }
      for (const [fid, form] of Object.entries(forms)) {
        const prepared = queries.map(form)
        const qv = (await e.query(prepared.map((p) => p.text))).map(norm)
        const rk = new Map(queries.map((q, i) => [q.id, rank(qv[i], ids, dv, prepared[i].keep)]))
        const th = avg(byCat('thematic'), (q) => rk.get(q.id)!), ng = avg(byCat('negation'), (q) => rk.get(q.id)!)
        matrix[e.name][`${c.id} × ${fid}`] = { thematic: th, negation: ng, negationStructured: fid.startsWith('Q2') ? ng : NaN }
        console.log(`${e.name.padEnd(28)} ${c.id} × ${fid.padEnd(36)} thematic ${f3(th)}  negation ${f3(ng)}`)
        if (e.name.startsWith('direct') && c.id === 'C0' && fid.startsWith('Q0')) {
          // Where do the two retrievers differ? Relevant items found by only one of them in the top 20.
          let both = 0, semOnly = 0, lexOnly = 0, neither = 0
          for (const q of byCat('thematic')) for (const id of Object.keys(q.judgments)) {
            const s = rk.get(q.id)!.slice(0, 20).includes(id), l = b1.get(q.id)!.slice(0, 20).includes(id)
            if (s && l) both++; else if (s) semOnly++; else if (l) lexOnly++; else neither++
          }
          overlap['C0×Q0 thematic relevant items in top 20'] = { both, semanticOnly: semOnly, lexicalOnly: lexOnly, neither }
          // Oracle fusion: per query the better of the two lists (an upper bound on any fusion of them).
          overlap['oracleBestOfSemanticAndB1 (thematic)'] = mean(byCat('thematic').map((q) => Math.max(nd(rk.get(q.id)!, q) ?? 0, nd(b1.get(q.id)!, q) ?? 0)))
          // Literal vs paraphrase-only relevant items: does the model help where the words do not match?
          const lit = new Map(items.map((i) => [i.id, new Set(i.expressed.filter((x) => x.literal).map((x) => x.theme))]))
          const themeOf = (q: BenchQuery): string | undefined => THEMES.find((t) => Object.values(t.ask).flat().includes(q.text))?.id
          const tally = { literal: { n: 0, sem: 0, lex: 0 }, paraphrase: { n: 0, sem: 0, lex: 0 } }
          for (const q of byCat('thematic')) {
            const th = themeOf(q); if (!th) continue
            for (const id of Object.keys(q.judgments)) {
              const k = lit.get(id)?.has(th) ? 'literal' : 'paraphrase'
              tally[k].n++; if (rk.get(q.id)!.slice(0, 20).includes(id)) tally[k].sem++; if (b1.get(q.id)!.slice(0, 20).includes(id)) tally[k].lex++
            }
          }
          overlap['relevant items found in top 20, by whether the overview uses the literal theme word'] = tally
        }
      }
    }
  }
  if (endpoint) {
    try {
      const direct = JSON.parse((await import('fs')).readFileSync(join(outDir, 'direct.json'), 'utf8')) as { vectors: number[][]; padding_invariance_min_cosine: number; doc_tokens: unknown; sanity_pass: number; sanity_total: number; negation_probe: unknown }
      const profile = getProfile('multilingual-e5-small')!
      const tmp = createDb(':memory:'); runMigrations(tmp, join(__dirname, '../drizzle'))
      const helix = createHttpEmbeddingProvider(tmp, profile, { endpoint, model })
      const docTexts = probeTexts.slice(0, 16).map((t) => t.replace(/^passage: /, '')); const qTexts = probeTexts.slice(16).map((t) => t.replace(/^query: /, ''))
      const hv = [...(await helix.embedDocuments(docTexts)), ...(await Promise.all(qTexts.map((t) => helix.embedQuery(t))))]
      const sv = (await directEmbedder(endpoint, model, '', '').docs(probeTexts)).map(norm)
      const cos = (a: ArrayLike<number>, b: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }
      const dh = direct.vectors.map((v, i) => cos(norm(Float32Array.from(v)), hv[i])), ds = direct.vectors.map((v, i) => cos(norm(Float32Array.from(v)), sv[i]))
      report.independentVerification = {
        directOnnxVsHelixProviderMinCosine: Math.min(...dh), directOnnxVsServerMinCosine: Math.min(...ds), paddingInvarianceMinCosine: direct.padding_invariance_min_cosine,
        docTokens: direct.doc_tokens, sanity: `${direct.sanity_pass}/${direct.sanity_total} relevant-over-irrelevant orderings`, negationProbe: direct.negation_probe, probes: probeTexts.length,
      }
      console.log('independent verification', JSON.stringify(report.independentVerification))
    } catch (e) { report.independentVerification = { status: 'NOT_RUN', reason: e instanceof Error ? e.message : 'direct.json missing; run bench/embed-server/direct_check.py first' } }
  }
  report.matrix = matrix
  report.overlap = overlap

  // Corpus characteristics (model embeddings, overview only): within-theme vs across-theme similarity.
  if (endpoint) {
    const e = embedders[0]
    const withOv = items.filter((i) => i.overview && i.expressed.some((x) => x.primary))
    const dv = (await e.docs(withOv.map((i) => i.overview as string))).map(norm)
    const th = withOv.map((i) => i.expressed.find((x) => x.primary)!.theme)
    let within = 0, wn = 0, across = 0, an = 0
    for (let i = 0; i < dv.length; i += 3) for (let j = i + 1; j < dv.length; j += 3) { const s = dot(dv[i], dv[j]); if (th[i] === th[j]) { within += s; wn++ } else { across += s; an++ } }
    const hv = (await hashEmbedder(384).docs(withOv.map((i) => i.overview as string))).map(norm)
    let hw = 0, hwn = 0, ha = 0, han = 0
    for (let i = 0; i < hv.length; i += 3) for (let j = i + 1; j < hv.length; j += 3) { const s = dot(hv[i], hv[j]); if (th[i] === th[j]) { hw += s; hwn++ } else { ha += s; han++ } }
    report.corpus = { model: { withinTheme: within / wn, acrossTheme: across / an, gap: within / wn - across / an }, hashControl: { withinTheme: hw / hwn, acrossTheme: ha / han, gap: hw / hwn - ha / han }, note: 'overview-only embeddings of items with a primary theme; every third pair sampled' }
    console.log('corpus similarity', JSON.stringify(report.corpus))
  }
  void recallAt; void createHttpEmbeddingProvider; void getProfile; void createDb; void runMigrations
  env.cleanup()
  writeFileSync(join(outDir, `diagnose-${endpoint ? 'model' : 'control'}.json`), JSON.stringify(report, null, 2), { mode: 0o600 })
}
void main()
