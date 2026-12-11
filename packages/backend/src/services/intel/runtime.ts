import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { logger } from '../../lib/logger'
import { registerReindexListener } from '../library/searchIndex'
import { activeConversionCount } from '../playback/transcodeSessions'
import { Breaker, Gate } from './guard'
import { loadDocs, DOC_VERSION } from './knowledgeDoc'
import { putEmbedding } from './embeddingStore'
import { createHttpEmbeddingProvider } from './providers/httpEmbedding'
import { getProfile } from './providers/modelProfiles'
import { ProviderError, type EmbeddingProvider } from './providers/types'
import { readSettings, writeSettings, type IntelSettings } from './settings'
import { decide, liveSignals, type Decision, type Signals } from './governor'
import { applyGovernorVeto } from './governorVeto'

/**
 * Per-database intelligence runtime: provider, protection (bounded concurrency, timeouts, circuit breaker)
 * and the incremental indexer. Everything here is inert unless an administrator enabled intelligence AND a
 * provider is configured. Indexing is pull-based (the queue is "documents whose embedding is missing or
 * stale"), so it is bounded by construction, resumable after a crash, and idempotent.
 */

const DIRTY_CAP = 20_000
const INTEL_KIND_LIST = sql`('movie', 'show', 'other')`

export interface IntelStatus {
  enabled: boolean
  configured: boolean
  provider: null | { profile: string; modelKey: string; dims: number; locality: string }
  breaker: { open: boolean; failures: number; retryInMs: number }
  coverage: { items: number; docs: number; embedded: number; stale: number; byCompleteness: Record<string, number> }
  indexing: { running: boolean; pausedForPlayback: boolean; held: 'ok' | 'playback' | 'memory' | 'load' | 'outside_window' | 'pressure'; dirty: number; lastError: string | null; lastRunAt: string | null }
  load: { query: { active: number; queued: number } }
  governor: { profile: string; indexingWindow: boolean; decision: Decision['reason'] }
  candidate: null | { profile: string; modelKey: string; dims: number; embedded: number; total: number; ready: boolean }
  previous: null | { modelKey: string; embedded: number; rollbackPossible: boolean }
  configError: string | null
}

/** The stored model key a configured embedding will write under (must match the provider's own key). */
export const keyOf = (e: NonNullable<IntelSettings['embedding']>): string => `${e.profile}:${e.modelSha256 ?? `unpinned:${e.model}`}`

export class IntelRuntime {
  settings: IntelSettings
  provider: EmbeddingProvider | null = null
  configError: string | null = null
  readonly breaker = new Breaker()
  readonly queryGate = new Gate(2, 8)
  private readonly batchGate = new Gate(1, 1)
  private dirty = new Set<string>()
  private fullSweep = true
  private timer: NodeJS.Timeout | null = null
  private running = false
  private abort = new AbortController()
  private pausedForPlayback = false
  /** Pause between embedding batches. null = the governor's hardware profile decides. Tests set 0. */
  pauseMs: number | null = null
  candidate: EmbeddingProvider | null = null
  private held: Decision['reason'] = 'ok'
  private signalsOverride: (() => Signals) | null = null
  private lastError: string | null = null
  private lastRunAt: string | null = null
  private testProvider: EmbeddingProvider | null = null

  constructor(private readonly db: DrizzleDB) {
    this.settings = readSettings(db)
    this.build()
  }

  private build(): void {
    this.provider = null
    this.candidate = null
    this.configError = null
    this.held = 'ok'
    if (this.testProvider) { this.provider = this.testProvider; return }
    if (!this.settings.enabled) return
    const make = (e: NonNullable<IntelSettings['embedding']>) => {
      const profile = getProfile(e.profile)
      if (!profile) throw new Error('Unknown model profile')
      return createHttpEmbeddingProvider(this.db, profile, { endpoint: e.endpoint, model: e.model, modelSha256: e.modelSha256, lanApproval: e.lanApproval })
    }
    try {
      if (this.settings.embedding) this.provider = make(this.settings.embedding)
      if (this.settings.candidate) this.candidate = make(this.settings.candidate)
    } catch (err) {
      this.configError = err instanceof Error ? err.message : 'Provider configuration invalid'
    }
  }

  private signals(): Signals { return this.signalsOverride ? this.signalsOverride() : liveSignals(activeConversionCount()) }
  /** Tests only: deterministic governor signals. */
  setSignalsForTests(f: (() => Signals) | null): void { this.signalsOverride = f }

  /** Begin building a second index with a different model. Serves nothing until activated. */
  setCandidate(e: IntelSettings['embedding']): void {
    writeSettings(this.db, { ...readSettings(this.db), candidate: e })
    this.reconfigure()
  }

  /** Candidate coverage: how many current documents have an embedding under the candidate model. */
  private coverageOf(key: string): { embedded: number; total: number } {
    const total = this.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_docs`)?.n ?? 0
    const embedded = this.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_embeddings e JOIN intel_docs d ON d.media_item_id = e.media_item_id AND d.doc_hash = e.doc_hash WHERE e.model_key = ${key}`)?.n ?? 0
    return { embedded, total }
  }

  /** Swap the candidate in. Refused unless it fully covers the current documents, so search never serves a half-built index. */
  activateCandidate(): { ok: true } | { ok: false; reason: 'no_candidate' | 'not_ready' } {
    const c = this.candidate
    if (!c || !this.settings.candidate) return { ok: false, reason: 'no_candidate' }
    const cov = this.coverageOf(c.modelKey)
    if (cov.total === 0 || cov.embedded < cov.total) return { ok: false, reason: 'not_ready' }
    const cur = readSettings(this.db)
    writeSettings(this.db, { ...cur, embedding: cur.candidate, candidate: null, previous: cur.embedding })
    this.reconfigure()
    return { ok: true }
  }

  /** Return to the previous model if its embeddings are still stored and complete for the current documents. */
  rollback(): { ok: true } | { ok: false; reason: 'no_previous' | 'not_ready' } {
    const cur = readSettings(this.db)
    if (!cur.previous) return { ok: false, reason: 'no_previous' }
    const cov = this.coverageOf(keyOf(cur.previous))
    if (cov.total > 0 && cov.embedded < cov.total) return { ok: false, reason: 'not_ready' }
    writeSettings(this.db, { ...cur, embedding: cur.previous, candidate: cur.embedding, previous: null })
    this.reconfigure()
    return { ok: true }
  }

  /** Delete stored embeddings of every model that is neither active, candidate nor previous. */
  pruneUnusedModels(): number {
    const keep = [this.provider?.modelKey, this.candidate?.modelKey, ...this.previousKeys()].filter((k): k is string => !!k)
    const r = keep.length
      ? this.db.run(sql`DELETE FROM intel_embeddings WHERE model_key NOT IN (${sql.join(keep.map((k) => sql`${k}`), sql`, `)})`)
      : this.db.run(sql`DELETE FROM intel_embeddings`)
    return Number((r as { changes?: number })?.changes ?? 0)
  }
  private previousKeys(): string[] { return this.settings.previous ? [keyOf(this.settings.previous)] : [] }

  /** Re-read settings (after an admin change) and restart background work accordingly. */
  reconfigure(): void {
    this.stop()
    this.settings = readSettings(this.db)
    this.breaker.reset()
    this.fullSweep = true
    this.build()
    if (this.enabled) this.schedule(0)
  }

  /** Tests only: inject a provider (never selectable through settings or the API). */
  setProviderForTests(p: EmbeddingProvider | null, enabled = true): void {
    this.testProvider = p
    this.settings = { ...this.settings, enabled }
    this.build()
    this.signalsOverride = () => ({ now: new Date(), load1: 0, cores: 4, activeConversions: activeConversionCount() })
    if (p && enabled) { this.fullSweep = true; this.schedule(0) }
  }

  get enabled(): boolean { return this.settings.enabled && this.provider !== null }
  get semanticAvailable(): boolean { return this.enabled && !this.breaker.isOpen }

  /** Called when items were (re)indexed lexically: their knowledge documents may have changed. */
  noteChanged(ids: string[] | null): void {
    if (!this.enabled) return
    if (ids === null) { this.fullSweep = true; this.dirty.clear(); this.schedule(500); return }
    for (const id of ids) {
      if (this.dirty.size >= DIRTY_CAP) { this.fullSweep = true; this.dirty.clear(); break }
      this.dirty.add(id)
    }
    this.schedule(500)
  }

  async embedQuery(text: string, signal?: AbortSignal): Promise<Float32Array> {
    const p = this.provider
    if (!p || !this.semanticAvailable) throw new ProviderError('unavailable', 'Semantic search unavailable')
    try {
      const v = await this.queryGate.run(() => p.embedQuery(text, signal), signal)
      this.breaker.success()
      return v
    } catch (e) {
      if (e instanceof ProviderError && (e.code === 'busy' || e.code === 'loading' || e.code === 'cancelled')) throw e
      this.breaker.failure()
      throw e
    }
  }

  private schedule(ms: number): void {
    if (this.timer || !this.enabled) return
    this.timer = setTimeout(() => { this.timer = null; void this.tick() }, ms)
    this.timer.unref?.()
  }

  stop(): void {
    this.abort.abort()
    this.abort = new AbortController()
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /** One indexing pass; exposed so tests and the admin "reindex now" action can drive it deterministically. */
  async tick(): Promise<void> {
    if (this.running || !this.provider || !this.enabled) return
    this.running = true
    const signal = this.abort.signal
    try {
      await this.refreshDocs()
      // The active model first (search depends on it), then the candidate being built beside it.
      for (const p of [this.provider, this.candidate]) {
        if (!p || signal.aborted) continue
        const again = await this.indexWith(p, signal)
        if (again !== null) { this.schedule(again); return }
      }
    } finally {
      this.running = false
      this.lastRunAt = new Date().toISOString()
    }
  }

  /** Embed missing/stale documents with one provider. Returns null when finished, or ms to wait before resuming. */
  private async indexWith(p: EmbeddingProvider, signal: AbortSignal): Promise<number | null> {
    for (;;) {
      if (signal.aborted) return null
      const sig = this.signals()
      // The optional pressure veto can only deny what the baseline permits; disabled (default) it returns the baseline untouched.
      const d = applyGovernorVeto(this.db, decide(this.settings.governor, sig), sig)
      this.held = d.reason
      this.pausedForPlayback = d.reason === 'playback'
      if (!d.allowed) return d.retryInMs
      if (this.breaker.isOpen) return this.breaker.state.retryInMs + 100
      const stale = this.db.all<{ id: string }>(sql`
        SELECT d.media_item_id AS id FROM intel_docs d
        LEFT JOIN intel_embeddings e ON e.media_item_id = d.media_item_id AND e.model_key = ${p.modelKey}
        WHERE e.doc_hash IS NULL OR e.doc_hash != d.doc_hash
        ORDER BY d.media_item_id LIMIT ${Math.min(d.batch, p.maxBatch)}`)
      if (stale.length === 0) return null
      const docs = loadDocs(this.db, stale.map((x) => x.id))
      if (docs.length === 0) return null
      try {
        const vecs = await this.batchGate.run(() => p.embedDocuments(docs.map((x) => x.text), signal), signal)
        for (let i = 0; i < docs.length; i++) {
          putEmbedding(this.db, docs[i].id, p.modelKey, vecs[i], docs[i].hash)
          this.db.run(sql`UPDATE intel_docs SET doc_hash = ${docs[i].hash}, built_at = ${new Date().toISOString()} WHERE media_item_id = ${docs[i].id}`)
        }
        this.breaker.success()
        this.lastError = null
      } catch (e) {
        if (e instanceof ProviderError && e.code === 'cancelled') return null
        if (e instanceof ProviderError && (e.code === 'loading' || e.code === 'busy')) {
          // The model server is waking up or full: a normal state, not a failure. Wait and try again; never trip the breaker.
          this.lastError = e.code
          return 3_000
        }
        this.breaker.failure()
        this.lastError = e instanceof ProviderError ? e.code : 'error'
        logger.warn({ code: this.lastError }, 'Intelligence indexing batch failed')
        return Math.max(this.breaker.state.retryInMs, 15_000)
      }
      const pause = this.pauseMs ?? d.pauseMs
      if (pause > 0) await new Promise((r) => setTimeout(r, pause))
    }
  }

  /** Make intel_docs match the catalog: hash new and changed items, drop documents for items that left the index kinds. */
  private async refreshDocs(): Promise<void> {
    const upsert = (id: string, hash: string, completeness: string) => this.db.run(sql`
      INSERT INTO intel_docs (media_item_id, doc_version, doc_hash, completeness, built_at) VALUES (${id}, ${DOC_VERSION}, ${hash}, ${completeness}, ${new Date().toISOString()})
      ON CONFLICT(media_item_id) DO UPDATE SET doc_hash = excluded.doc_hash, doc_version = excluded.doc_version, completeness = excluded.completeness, built_at = excluded.built_at
      WHERE intel_docs.doc_hash != excluded.doc_hash OR intel_docs.doc_version != excluded.doc_version`)
    let ids: string[]
    if (this.fullSweep) {
      this.fullSweep = false
      this.dirty.clear()
      ids = this.db.all<{ id: string }>(sql`SELECT id FROM media_items WHERE kind IN ${INTEL_KIND_LIST} ORDER BY id`).map((r) => r.id)
      this.db.run(sql`DELETE FROM intel_docs WHERE media_item_id NOT IN (SELECT id FROM media_items WHERE kind IN ${INTEL_KIND_LIST})`)
    } else {
      ids = [...this.dirty]
      this.dirty.clear()
    }
    for (let i = 0; i < ids.length; i += 300) {
      const docs = loadDocs(this.db, ids.slice(i, i + 300))
      for (const d of docs) if (d.kind === 'movie' || d.kind === 'show' || d.kind === 'other') upsert(d.id, d.hash, d.completeness)
      if (i + 300 < ids.length) await new Promise((r) => setImmediate(r))
    }
  }

  status(): IntelStatus {
    const key = this.provider?.modelKey ?? ''
    const items = this.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_items WHERE kind IN ${INTEL_KIND_LIST}`)?.n ?? 0
    const docs = this.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_docs`)?.n ?? 0
    const embedded = key ? this.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM intel_embeddings e JOIN intel_docs d ON d.media_item_id = e.media_item_id AND d.doc_hash = e.doc_hash WHERE e.model_key = ${key}`)?.n ?? 0 : 0
    const byCompleteness: Record<string, number> = {}
    for (const r of this.db.all<{ c: string; n: number }>(sql`SELECT completeness AS c, count(*) AS n FROM intel_docs GROUP BY completeness`)) byCompleteness[r.c] = r.n
    const q = this.queryGate.load
    return {
      enabled: this.settings.enabled,
      configured: this.provider !== null,
      provider: this.provider ? { profile: this.provider.profileId, modelKey: this.provider.modelKey, dims: this.provider.dims, locality: this.provider.locality } : null,
      breaker: this.breaker.state,
      coverage: { items, docs, embedded, stale: Math.max(0, items - embedded), byCompleteness },
      indexing: { running: this.running, pausedForPlayback: this.pausedForPlayback, held: this.held, dirty: this.dirty.size, lastError: this.lastError, lastRunAt: this.lastRunAt },
      load: { query: q },
      governor: { profile: this.settings.governor.profile, indexingWindow: this.settings.governor.indexingWindow !== null, decision: this.held },
      candidate: this.candidate ? { profile: this.candidate.profileId, modelKey: this.candidate.modelKey, dims: this.candidate.dims, ...(() => { const c = this.coverageOf(this.candidate!.modelKey); return { embedded: c.embedded, total: c.total, ready: c.total > 0 && c.embedded >= c.total } })() } : null,
      previous: this.settings.previous ? (() => { const k = keyOf(this.settings.previous!); const c = this.coverageOf(k); return { modelKey: k, embedded: c.embedded, rollbackPossible: c.embedded > 0 } })() : null,
      configError: this.configError,
    }
  }
}

const runtimes = new WeakMap<DrizzleDB, IntelRuntime>()
export function getIntelRuntime(db: DrizzleDB): IntelRuntime {
  let r = runtimes.get(db)
  if (!r) { r = new IntelRuntime(db); runtimes.set(db, r) }
  return r
}

// Lexical reindexing is the single choke point every metadata change passes through; follow it.
registerReindexListener((db, ids) => { runtimes.get(db)?.noteChanged(ids) })
