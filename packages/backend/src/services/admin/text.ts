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

/**
 * Text that came from another Home or a failed request may quote an address, a header or a token. Diagnostics keep the shape of the
 * message and drop anything that could be used to reach or impersonate: URLs, Authorization values, key=value secrets and long
 * token-like runs.
 */
export function redactDiagnostic(v: unknown, max = 160): string {
  const s = safeText(v, 1000)
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[address]')
    .replace(/\b(authorization|bearer|basic)\b[:=\s]+\S+(\s+\S+)?/gi, '$1 [removed]')
    .replace(/\b(token|secret|password|passphrase|key|credential|cookie|signature|sig)s?\b\s*[:=]\s*\S+/gi, '$1=[removed]')
    .replace(/\b[A-Za-z0-9_\-+/=]{24,}\b/g, '[removed]')
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}
