/**
 * Wave VIII FINAL narrow E5 evaluation. PRE-REGISTERED in docs/wave-viii/FINAL_E5_PREREGISTRATION.md (committed before
 * any inference). Runs ONCE: the result file is created exclusively and a second run refuses.
 *
 *   HELIX_BENCH_EMBED_ENDPOINT=http://127.0.0.1:18089 HELIX_BENCH_EMBED_MODEL=local \
 *     tsx bench/final/evaluate.ts --out data/final-e5-eval
 *   --dry-run   plumbing only: E is replaced by a second hash embedder, nothing is written, the result is NOT an evaluation.
 *
 * Every system is the ACTUAL production path: GET /api/v1/search on a real Helix server (buildServer), as a non-admin member
 * who can see one library and not the other (the hidden fixtures).
 *   B1  strong lexical                    q, mode=strong
 *   P   planner, strong lexical fallback  q, mode=strong, interpret=1
 *   H   P + semantic fusion, hash control q, mode=hybrid, interpret=1, provider = deterministic hashing embedder (384 d)
 *   E   P + semantic fusion, real e5      q, mode=hybrid, interpret=1, provider = multilingual-e5-small fp32 (loopback)
 *   D   direct e5 cosine ranking          diagnostic only, never admitted
 * P, H and E share scope, predicates (planFilters), candidate budgets (FUSION.listDepth), fusion (RRF k=60, ties by id),
 * the query text, and the document text (the Helix knowledge document). Only the embedding provider differs between H and E.
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync, mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { execSync } from 'child_process'
import { sql } from 'drizzle-orm'
import { createDb } from '../../src/db/client'
import { runMigrations } from '../../src/db/migrate'
import { bootstrap } from '../../src/bootstrap'
import { buildServer } from '../../src/server'
import { users } from '../../src/db/schema'
import { hashPassword } from '../../src/services/auth/password'
import { createLocalLibrary, grant } from '../../tests/helpers/fixtures'
import { seedItems } from '../../tests/helpers/intelFixtures'
import { rebuildSearchIndex } from '../../src/services/library/searchIndex'
import { writeSettings } from '../../src/services/intel/settings'
import { getIntelRuntime } from '../../src/services/intel/runtime'
import { loadDocs } from '../../src/services/intel/knowledgeDoc'
import { createTestHashProvider } from '../../src/services/intel/providers/testHash'
import { getProfile } from '../../src/services/intel/providers/modelProfiles'
import type { EmbeddingProvider } from '../../src/services/intel/providers/types'
import { createHttpEmbeddingProvider } from '../../src/services/intel/providers/httpEmbedding'
import { ndcgAt, mean, pairedBootstrap } from '../metrics'
import { FINAL_ITEMS, FINAL_QUERIES, finalJudgments, finalManifest, type FinalQuery } from './finalSet'

// ---- pre-registered constants (docs/wave-viii/FINAL_E5_PREREGISTRATION.md) ----
export const RULE = {
  discoveryCategories: ['paraphrase', 'multilingual', 'relationship', 'exclusion', 'sparse', 'ambiguous'] as const,
  absoluteMinOverB1: 0.10,
  incrementalMinOverP: 0.03,
  incrementalMinOverH: 0.03,
  knownItemMaxRegression: 0.02,
  bootstrapIters: 10000,
  bootstrapSeed: 20261207,
  k: 10,
} as const

const arg = (n: string) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : undefined }
const DRY = process.argv.includes('--dry-run')
type Vec = Float32Array
type Sys = 'B1' | 'P' | 'H' | 'E' | 'D'
interface Resp { ids: string[]; intent?: string; chips: Array<{ id: string; kind: string; label: string }>; reasons: Map<string, Array<{ kind: string; text: string; truth: string }>>; providers: string[]; degraded?: string | null; ms: number }

function verifyFreeze(): ReturnType<typeof finalManifest> {
  const frozen = JSON.parse(readFileSync(join(__dirname, '../data/final.v1.json'), 'utf8'))
  const now = finalManifest()
  for (const k of ['itemsSha256', 'queriesSha256', 'judgmentsSha256'] as const) if (frozen[k] !== now[k]) throw new Error(`REFUSED: the final set changed after it was frozen (${k})`)
  return now
}

interface Env { db: ReturnType<typeof createDb>; app: ReturnType<typeof buildServer>; cookie: string; pub: string; hid: string; dir: string; close: () => Promise<void> }

async function buildEnv(name: string, makeProvider: ((db: ReturnType<typeof createDb>) => EmbeddingProvider) | null): Promise<Env & { provider: EmbeddingProvider | null }> {
  const dir = mkdtempSync(join(tmpdir(), `helix-final-${name}-`))
  const db = createDb(join(dir, 'final.db'))
  runMigrations(db, join(__dirname, '../../drizzle'))
  const nodeId = await bootstrap(db, dir)
  const app = buildServer(db, nodeId, 'http://127.0.0.1:1', dir, { stream: { write() { /* quiet */ } } as unknown as NodeJS.WritableStream, level: 'silent' })
  const pw = 'final-eval-' + Math.random().toString(36).slice(2)
  if ((await app.inject({ method: 'POST', url: '/api/v1/auth/setup', payload: { username: 'evaladmin', password: pw } })).statusCode !== 200) throw new Error('setup failed')
  const now = new Date().toISOString()
  await db.insert(users).values({ id: crypto.randomUUID(), display_name: 'member', role: 'user', username: 'member', password_hash: await hashPassword(pw), disabled: 0, created_at: now, updated_at: now })
  const pub = await createLocalLibrary(db, nodeId, 'Public', join(dir, 'pub'), 'movies')
  const hid = await createLocalLibrary(db, nodeId, 'Private', join(dir, 'hid'), 'movies')
  const member = (await db.select().from(users)).find((u) => u.username === 'member')!
  await grant(db, pub, member.id)
  seedItems(db, FINAL_ITEMS.map((i) => ({ id: i.id, library: i.hidden ? hid : pub, title: i.title, original: i.original, year: i.year, overview: i.overview || undefined, kind: i.kind, genres: i.genres, directors: i.directors, cast: i.cast })))
  for (const i of FINAL_ITEMS) db.run(sql`UPDATE media_items SET runtime_seconds = ${i.runtimeMin === null ? null : i.runtimeMin * 60} WHERE id = ${i.id}`)
  rebuildSearchIndex(db)
  writeSettings(db, { enabled: true, semanticWeight: 1, embedding: null })
  const rt = getIntelRuntime(db); rt.reconfigure(); rt.pauseMs = 0
  const provider = makeProvider ? makeProvider(db) : null
  if (provider) {
    rt.setProviderForTests(provider)
    for (let i = 0; i < 30; i++) {
      await rt.tick()
      const c = rt.status().coverage
      if (c.embedded >= c.items) break
      await new Promise((r) => setTimeout(r, 2000))
    }
    const c = rt.status().coverage
    if (c.embedded < c.items) throw new Error(`ABORTED before any result: ${name} index incomplete (${c.embedded}/${c.items})`)
  }
  const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'member', password: pw } })
  const cookie = String(login.headers['set-cookie'] ?? '').split(';')[0]
  if (!cookie) throw new Error('login failed')
  return { db, app, cookie, pub, hid, dir, provider, close: async () => { rt.stop(); await app.close(); rmSync(dir, { recursive: true, force: true }) } }
}

async function query(env: Env, q: string, mode: 'strong' | 'hybrid', interpret: boolean): Promise<Resp> {
  const t0 = performance.now()
  const r = await env.app.inject({ method: 'GET', url: `/api/v1/search?q=${encodeURIComponent(q)}&mode=${mode}&kind=movie,show&limit=50&explain=1${interpret ? '&interpret=1' : ''}`, headers: { cookie: env.cookie } })
  const ms = performance.now() - t0
  if (r.statusCode !== 200) throw new Error(`search answered ${r.statusCode}`)
  const d = JSON.parse(r.body).data
  return { ids: d.items.map((i: { id: string }) => i.id), intent: d.intent, chips: d.interpretation?.understood ?? [], reasons: new Map(d.items.map((i: { id: string; reasons?: unknown[] }) => [i.id, (i.reasons ?? []) as never])), providers: d.providers ?? [], degraded: d.degraded, ms }
}

const unit = (v: Vec): Vec => { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; return v.map((x) => x / n) as Vec }
const dot = (a: Vec, b: Vec) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }

/** Facts the server stated about a returned title must match the catalogue. */
function verifyFacts(id: string, reasons: Array<{ kind: string; text: string; truth: string }>): string[] {
  const it = FINAL_ITEMS.find((i) => i.id === id)!
  const bad: string[] = []
  for (const r of reasons) {
    if (r.truth !== 'fact') continue
    let m: RegExpExecArray | null
    if ((m = /^Genre: (.+)\.$/.exec(r.text)) && !it.genres.includes(m[1])) bad.push(r.text)
    if ((m = /^Released (\d{4})\.$/.exec(r.text)) && Number(m[1]) !== it.year) bad.push(r.text)
    if ((m = /^Runs (\d+) min\.$/.exec(r.text)) && (it.runtimeMin === null || Math.abs(Number(m[1]) - it.runtimeMin) > 1)) bad.push(r.text)
    if ((m = /^Credits (.+)\.$/.exec(r.text)) && ![...it.directors, ...it.cast].includes(m[1])) bad.push(r.text)
  }
  return bad
}

async function main() {
  const manifest = verifyFreeze()
  const out = arg('--out') ?? 'data/final-e5-eval'
  const resultFile = join(out, 'evaluation.json')
  if (!DRY) {
    mkdirSync(out, { recursive: true, mode: 0o700 })
    if (existsSync(resultFile)) throw new Error('REFUSED: the final evaluation has already run once; its result is final')
  }
  const endpoint = process.env.HELIX_BENCH_EMBED_ENDPOINT, model = process.env.HELIX_BENCH_EMBED_MODEL ?? 'local'
  if (!DRY && !endpoint) throw new Error('HELIX_BENCH_EMBED_ENDPOINT is required (loopback e5 server); use --dry-run for plumbing')
  const profile = getProfile('multilingual-e5-small')!
  const rev = (() => { try { return execSync('git rev-parse HEAD', { cwd: __dirname }).toString().trim() } catch { return 'unknown' } })()

  const envP = await buildEnv('P', null)
  const envH = await buildEnv('H', () => createTestHashProvider(384, 'final-hash-control'))
  const envE = await buildEnv('E', (db) => DRY ? createTestHashProvider(384, 'final-dry-run-not-e5') : createHttpEmbeddingProvider(db, profile, { endpoint: endpoint!, model, lanApproval: null, queryTimeoutMs: 120_000, batchTimeoutMs: 120_000 }))
  const eProvider = envE.provider!

  // D (diagnostic): direct cosine ranking of the same Helix documents, no Helix retrieval code
  const docs = loadDocs(envE.db, FINAL_ITEMS.filter((i) => !i.hidden).map((i) => i.id))
  // Batched: the embedding server refuses more than 32 inputs per request (the runtime indexer batches too).
  const dDocs: Float32Array[] = []
  for (let i = 0; i < docs.length; i += 16) {
    const part = await eProvider.embedDocuments(docs.slice(i, i + 16).map((d) => d.text))
    for (const v of part as ArrayLike<number>[]) dDocs.push(unit(Float32Array.from(v)))
  }

  const res: Record<Sys, Map<string, Resp>> = { B1: new Map(), P: new Map(), H: new Map(), E: new Map(), D: new Map() }
  for (const q of FINAL_QUERIES) {
    res.B1.set(q.id, await query(envP, q.text, 'strong', false))
    res.P.set(q.id, await query(envP, q.text, 'strong', true))
    res.H.set(q.id, await query(envH, q.text, 'hybrid', true))
    res.E.set(q.id, await query(envE, q.text, 'hybrid', true))
    const t0 = performance.now()
    const qv = unit(Float32Array.from(await eProvider.embedQuery(q.text)))
    const ranked = docs.map((d, i) => ({ id: d.id, s: dot(qv, dDocs[i]) })).sort((a, b) => b.s - a.s || (a.id < b.id ? -1 : 1)).slice(0, 50).map((x) => x.id)
    res.D.set(q.id, { ids: ranked, chips: [], reasons: new Map(), providers: ['direct'], ms: performance.now() - t0 })
  }

  // delete-hidden oracle on E: remove the hidden library, answers must not change
  const oracleQs = FINAL_QUERIES.filter((q) => q.category === 'hidden_probe' || q.category === 'exclusion' || q.category === 'paraphrase')
  envE.db.run(sql`DELETE FROM media_items WHERE library_id = ${envE.hid}`); rebuildSearchIndex(envE.db)
  const oracleDiffs: string[] = []
  for (const q of oracleQs) { const again = await query(envE, q.text, 'hybrid', true); if (JSON.stringify(again.ids) !== JSON.stringify(res.E.get(q.id)!.ids)) oracleDiffs.push(q.id) }

  // ---- scoring ----
  const J = new Map(FINAL_QUERIES.map((q) => [q.id, finalJudgments(q)]))
  const hiddenIds = new Set(FINAL_ITEMS.filter((i) => i.hidden).map((i) => i.id))
  const nd = (s: Sys, q: FinalQuery) => ndcgAt(res[s].get(q.id)!.ids, J.get(q.id)!, RULE.k) ?? 0
  const inCats = (cats: readonly string[]) => FINAL_QUERIES.filter((q) => cats.includes(q.category))
  const DISC = inCats(RULE.discoveryCategories), KI = inCats(['known_item'])
  const systems: Sys[] = ['B1', 'P', 'H', 'E', 'D']
  const cats = [...new Set(FINAL_QUERIES.map((q) => q.category))].filter((c) => c !== 'hidden_probe')
  const table = systems.map((s) => ({ system: s, discovery: mean(DISC.map((q) => nd(s, q))), knownItem: mean(KI.map((q) => nd(s, q))), ...Object.fromEntries(cats.map((c) => [c, mean(inCats([c]).map((q) => nd(s, q)))])) }))
  const bt = (a: Sys, b: Sys, qs: FinalQuery[]) => pairedBootstrap(qs.map((q) => nd(a, q)), qs.map((q) => nd(b, q)), RULE.bootstrapIters, RULE.bootstrapSeed)

  const leaks: Record<string, number> = {}
  for (const s of systems) leaks[s] = FINAL_QUERIES.reduce((n, q) => n + res[s].get(q.id)!.ids.filter((id) => hiddenIds.has(id)).length, 0)
  const exclusion = (s: Sys) => {
    let recognizedViolations = 0, statedGenreViolationsTop10 = 0, unrecognized = 0
    for (const q of inCats(['exclusion'])) {
      const r = res[s].get(q.id)!
      const top = r.ids.slice(0, RULE.k).map((id) => FINAL_ITEMS.find((i) => i.id === id)!)
      const recognizedGenres = r.chips.filter((c) => c.id.startsWith('exclude-genre:')).map((c) => c.id.slice('exclude-genre:'.length).toLowerCase())
      for (const it of r.ids.map((id) => FINAL_ITEMS.find((i) => i.id === id)!)) if (it.genres.some((g) => recognizedGenres.includes(g.toLowerCase()))) recognizedViolations++
      if (q.excludeGenre) {
        statedGenreViolationsTop10 += top.filter((it) => it.genres.some((g) => g.toLowerCase() === q.excludeGenre!.toLowerCase())).length
        if (s !== 'B1' && s !== 'D' && !recognizedGenres.includes(q.excludeGenre.toLowerCase())) unrecognized++
      }
    }
    return { recognizedViolations, statedGenreViolationsTop10, unrecognizedStatedExclusions: unrecognized }
  }
  const factProblems: Record<string, string[]> = {}
  for (const s of ['P', 'H', 'E'] as Sys[]) for (const q of FINAL_QUERIES) for (const [id, rs] of res[s].get(q.id)!.reasons) { const b = verifyFacts(id, rs); if (b.length) (factProblems[s] ??= []).push(`${q.id}/${id}: ${b.join('; ')}`) }
  const ALLOWED_CHIPS = new Set(['theme', 'genre', 'year', 'runtime', 'creator', 'similar', 'unwatched', 'taste', 'exclude', 'kind', 'text'])
  const badChips = FINAL_QUERIES.flatMap((q) => res.E.get(q.id)!.chips.filter((c) => !ALLOWED_CHIPS.has(c.kind)).map((c) => `${q.id}:${c.kind}`))

  const eVsB1 = bt('E', 'B1', DISC), eVsP = bt('E', 'P', DISC), eVsH = bt('E', 'H', DISC)
  const kiDelta = mean(KI.map((q) => nd('E', q))) - mean(KI.map((q) => nd('B1', q)))
  const exE = exclusion('E'), exP = exclusion('P')
  const semanticServed = FINAL_QUERIES.filter((q) => res.E.get(q.id)!.providers.includes('semantic') || res.E.get(q.id)!.providers.includes('lexical-strong')).length
  const eDegraded = FINAL_QUERIES.filter((q) => res.E.get(q.id)!.degraded).map((q) => q.id)
  const checks = {
    absoluteOverB1: { diff: eVsB1.diff, ci95: [eVsB1.lo, eVsB1.hi], pass: eVsB1.diff >= RULE.absoluteMinOverB1 && eVsB1.lo > 0 },
    incrementalOverP: { diff: eVsP.diff, ci95: [eVsP.lo, eVsP.hi], pass: eVsP.diff >= RULE.incrementalMinOverP && eVsP.lo > 0 },
    incrementalOverH: { diff: eVsH.diff, ci95: [eVsH.lo, eVsH.hi], pass: eVsH.diff >= RULE.incrementalMinOverH && eVsH.lo > 0 },
    knownItem: { deltaVsB1: kiDelta, pass: kiDelta >= -RULE.knownItemMaxRegression },
    exclusions: { E: exE, P: exP, pass: exE.recognizedViolations === 0 && exE.statedGenreViolationsTop10 <= exP.statedGenreViolationsTop10 },
    permission: { leaks, oracleDiffs, pass: Object.values(leaks).every((n) => n === 0) && oracleDiffs.length === 0 },
    noUnsupportedClaims: { factProblems, badChips, pass: !factProblems.E && badChips.length === 0 },
    semanticActuallyUsed: { degradedQueries: eDegraded, pass: eDegraded.length === 0 },
  }
  const admitted = Object.values(checks).every((c) => c.pass)
  const sign = (x: number) => (x > 1e-9 ? 'improved' : x < -1e-9 ? 'regressed' : 'unchanged')
  const perQuery = FINAL_QUERIES.map((q) => {
    const e = res.E.get(q.id)!, p = res.P.get(q.id)!
    const dP = nd('E', q) - nd('P', q), dH = nd('E', q) - nd('H', q), dB1 = nd('E', q) - nd('B1', q)
    const failure: string[] = []
    if (q.category !== 'known_item' && q.category !== 'hidden_probe' && p.intent !== 'discovery') failure.push('not_read_as_discovery')
    if (q.category === 'exclusion' && q.excludeGenre && !e.chips.some((c) => c.id.toLowerCase() === `exclude-genre:${q.excludeGenre!.toLowerCase()}`)) failure.push('exclusion_not_recognized')
    if (q.category === 'exclusion' && q.excludeTopic) failure.push('topic_exclusion_depends_on_taxonomy')
    if (q.topic && !p.chips.some((c) => c.kind === 'theme')) failure.push('topic_not_recognized_by_planner')
    if (q.category === 'sparse') failure.push('sparse_metadata')
    if (q.category === 'known_item' && nd('E', q) < nd('B1', q)) failure.push('known_item_displaced')
    if (Object.keys(J.get(q.id)!).length === 0) failure.push('no_relevant_visible')
    return { id: q.id, category: q.category, lang: q.lang, ndcg: Object.fromEntries(systems.map((s) => [s, Math.round(nd(s, q) * 1000) / 1000])), deltaEvsP: dP, deltaEvsH: dH, deltaEvsB1: dB1, vsP: sign(dP), intentP: p.intent ?? null, intentE: e.intent ?? null, failureCategories: failure }
  })
  const latency = Object.fromEntries(systems.map((s) => { const xs = FINAL_QUERIES.map((q) => res[s].get(q.id)!.ms).sort((a, b) => a - b); return [s, { p50: xs[Math.floor(xs.length * 0.5)], p95: xs[Math.floor(xs.length * 0.95)] }] }))
  const doc = {
    generatedAt: new Date().toISOString(), dryRun: DRY, gitRevision: rev, freeze: { verified: true, ...manifest }, rule: RULE,
    model: DRY ? null : { profile: profile.id, model, endpoint: 'loopback', precision: 'fp32' }, controlEmbedder: 'testHash-384',
    table, checks, verdict: DRY ? 'DRY_RUN_NOT_AN_EVALUATION' : admitted ? 'RETRIEVAL_QUALITY_ELIGIBLE' : 'NOT_ADMITTED',
    notes: ['Eligibility is retrieval quality only. The fp32 memory budget remains unsatisfied; semantic retrieval is not enabled by this result.', `${semanticServed} of ${FINAL_QUERIES.length} E responses reported providers.`],
    latencyMs: latency, perQuery,
  }
  await Promise.all([envP.close(), envH.close(), envE.close()])
  if (DRY) { console.log(JSON.stringify({ verdict: doc.verdict, table, checks }, null, 1)); return }
  writeFileSync(resultFile, JSON.stringify(doc, null, 2), { flag: 'wx', mode: 0o600 })
  console.log(JSON.stringify({ verdict: doc.verdict, table, checks }, null, 1))
}
main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1) })
