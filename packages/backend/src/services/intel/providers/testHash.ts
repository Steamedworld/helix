import { createHash } from 'crypto'
import { normalise } from './httpEmbedding'
import type { EmbeddingProvider } from './types'

/**
 * TEST-ONLY deterministic hashing embedder (bag of hashed word/trigram features). It exists to exercise the
 * provider contract, scoping, incremental indexing and oracle tests. It has NO semantic understanding and
 * must never be used as evidence of semantic-search quality; it cannot be selected through the admin API.
 */
export function createTestHashProvider(dims = 64, key = 'test-hash'): EmbeddingProvider {
  const embed = (text: string): Float32Array => {
    const v: number[] = new Array<number>(dims).fill(0)
    const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
    for (const w of words) {
      for (const feat of [w, ...Array.from({ length: Math.max(0, w.length - 2) }, (_, i) => w.slice(i, i + 3))]) {
        const h = createHash('sha1').update(feat).digest()
        v[h[0] % dims] += (h[1] & 1) ? 1.0 : -1.0
      }
    }
    if (!v.some((x) => x !== 0)) v[0] = 1
    return normalise(v)
  }
  return {
    modelKey: key, profileId: 'test-hash', dims, locality: 'in_process', maxBatch: 16,
    embedDocuments: async (texts) => texts.map(embed),
    embedQuery: async (t) => embed(t),
  }
}
