/**
 * Model-specific preprocessing. A profile records how text must be prepared for one embedding
 * model family. Profiles are evaluation candidates: listing one here does not admit the model.
 * License and checksum fields describe what the model card is EXPECTED to say and are verified
 * by the owner-run script (bench/verify-model.sh) before any model is admitted; they are not
 * evidence by themselves.
 */
export interface ModelProfile {
  id: string
  label: string
  dims: number
  maxInputChars: number
  /** Prepended to every search query before embedding. */
  queryPrefix: string
  /** Prepended to every document before embedding. */
  documentPrefix: string
  multilingual: boolean
  expectedLicense: string
  upstream: string
}

export const MODEL_PROFILES: Record<string, ModelProfile> = {
  'multilingual-e5-small': {
    id: 'multilingual-e5-small', label: 'multilingual-e5-small', dims: 384, maxInputChars: 2000,
    queryPrefix: 'query: ', documentPrefix: 'passage: ', multilingual: true,
    expectedLicense: 'MIT (to verify against the model card)', upstream: 'intfloat/multilingual-e5-small',
  },
  'bge-small-en-v1.5': {
    id: 'bge-small-en-v1.5', label: 'bge-small-en-v1.5 (English comparison)', dims: 384, maxInputChars: 2000,
    queryPrefix: 'Represent this sentence for searching relevant passages: ', documentPrefix: '', multilingual: false,
    expectedLicense: 'MIT (to verify against the model card)', upstream: 'BAAI/bge-small-en-v1.5',
  },
}

export function getProfile(id: string): ModelProfile | undefined {
  return MODEL_PROFILES[id]
}
