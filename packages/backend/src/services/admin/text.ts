import { createHash } from 'crypto'

/** Control characters, line/paragraph separators and bidi overrides. Built from code points so no invisible character lives in the source. */
const STRIP = new RegExp('[' + ([[0, 31], [127, 159], [8232, 8233], [8234, 8238], [8294, 8297]] as const).map(([a, b]) => String.fromCharCode(a) + '-' + String.fromCharCode(b)).join('') + ']', 'g')

/** Metadata, file names and diagnostic text are untrusted data: strip control characters and cap the length. */
export function safeText(v: unknown, max = 200): string {
  const s = typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v)
  const clean = s.replace(STRIP, ' ').replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

/** Stable JSON: object keys sorted, so equal facts always serialise (and hash) identically. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v)
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  const o = v as Record<string, unknown>
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`
}

export const sha256 = (s: string | Buffer): string => createHash('sha256').update(s).digest('hex')
export const hashOf = (v: unknown): string => sha256(canonical(v))

export const MAX_FACTS_CHARS = 8192

/** Diagnostic payloads are bounded: an oversized value is replaced by a marker rather than stored. */
export function boundJson(v: unknown, max = MAX_FACTS_CHARS): string {
  const s = canonical(v)
  if (s.length <= max) return s
  return canonical({ truncated: true, keys: v && typeof v === 'object' ? Object.keys(v as object).slice(0, 40) : [] })
}
