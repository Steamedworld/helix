import type { DrizzleDB } from '../../../db/client'
import { sql } from 'drizzle-orm'
import { randomUUID } from 'crypto'
import { guardEndpoint, type LanApproval } from './endpointGuard'
import { postJson } from './httpClient'
import type { ModelProfile } from './modelProfiles'
import { ProviderError, type EmbeddingProvider } from './types'

/**
 * Driver for an OpenAI-compatible `/v1/embeddings` server (llama.cpp server, Ollama, …) that the
 * administrator runs. Model-specific query/document prefixes come from the model profile.
 * LAN transfers are written to the disclosure audit (counts and byte sizes only, never text).
 */
export interface HttpEmbeddingConfig {
  endpoint: string
  model: string
  modelSha256?: string
  lanApproval?: LanApproval | null
  queryTimeoutMs?: number
  batchTimeoutMs?: number
}

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024

export function normalise(v: number[]): Float32Array {
  const out = new Float32Array(v.length)
  let n = 0
  for (let i = 0; i < v.length; i++) {
    const x = v[i]
    if (typeof x !== 'number' || !Number.isFinite(x)) throw new ProviderError('invalid_response', 'Provider returned a non-numeric vector')
    out[i] = x
    n += x * x
  }
  n = Math.sqrt(n)
  if (n === 0) throw new ProviderError('invalid_response', 'Provider returned a zero vector')
  for (let i = 0; i < out.length; i++) out[i] /= n
  return out
}

export function createHttpEmbeddingProvider(db: DrizzleDB, profile: ModelProfile, cfg: HttpEmbeddingConfig): EmbeddingProvider {
  const guarded = guardEndpoint(cfg.endpoint, cfg.lanApproval ?? null)
  const modelKey = `${profile.id}:${cfg.modelSha256 ?? `unpinned:${cfg.model}`}`

  async function call(inputs: string[], purpose: 'documents' | 'query', timeoutMs: number, signal?: AbortSignal): Promise<Float32Array[]> {
    const prefix = purpose === 'query' ? profile.queryPrefix : profile.documentPrefix
    const prepared = inputs.map((t) => `${prefix}${t.slice(0, profile.maxInputChars)}`)
    const body = { model: cfg.model, input: prepared }
    let ok = false
    try {
      const res = await postJson(guarded, '/v1/embeddings', body, { timeoutMs, maxResponseBytes: MAX_RESPONSE_BYTES, signal }) as { data?: Array<{ index?: number; embedding?: unknown }> }
      const data = res?.data
      if (!Array.isArray(data) || data.length !== prepared.length) throw new ProviderError('invalid_response', 'Provider returned the wrong number of vectors')
      const ordered = [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      const vecs = ordered.map((d) => {
        if (!Array.isArray(d.embedding) || d.embedding.length !== profile.dims) throw new ProviderError('invalid_response', `Provider returned vectors of the wrong size (expected ${profile.dims})`)
        return normalise(d.embedding as number[])
      })
      ok = true
      return vecs
    } finally {
      if (guarded.mode === 'lan') {
        try {
          db.run(sql`INSERT INTO intel_disclosure_audit (id, at, endpoint_label, purpose, items, bytes_sent, ok)
            VALUES (${randomUUID()}, ${new Date().toISOString()}, ${guarded.endpoint}, ${purpose}, ${prepared.length}, ${Buffer.byteLength(JSON.stringify(body))}, ${ok ? 1 : 0})`)
        } catch { /* audit must never break the request path; absence is visible in diagnostics */ }
      }
    }
  }

  return {
    modelKey, profileId: profile.id, dims: profile.dims, locality: guarded.mode === 'lan' ? 'lan' : 'loopback', maxBatch: 16,
    embedDocuments: (texts, signal) => call(texts, 'documents', cfg.batchTimeoutMs ?? 30_000, signal),
    embedQuery: async (text, signal) => (await call([text], 'query', cfg.queryTimeoutMs ?? 3_000, signal))[0],
  }
}
