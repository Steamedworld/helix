/**
 * Embedding provider seam. A provider turns text into fixed-size unit vectors. It never sees
 * anything but the text it is asked to embed (catalog metadata for documents, the search text for
 * queries): no user ids, histories or permissions. Every call is bounded by a timeout and an
 * AbortSignal, and provider failure always degrades to lexical retrieval.
 */
export type ProviderLocality = 'in_process' | 'loopback' | 'lan'

export interface EmbeddingProvider {
  /** Stable identifier of the model artifact in use; vectors from different keys are never compared. */
  readonly modelKey: string
  readonly profileId: string
  readonly dims: number
  readonly locality: ProviderLocality
  readonly maxBatch: number
  embedDocuments(texts: string[], signal?: AbortSignal): Promise<Float32Array[]>
  embedQuery(text: string, signal?: AbortSignal): Promise<Float32Array>
}

export class ProviderError extends Error {
  constructor(public code: 'busy' | 'loading' | 'timeout' | 'unavailable' | 'invalid_response' | 'blocked' | 'cancelled', message: string) { super(message) }
}
