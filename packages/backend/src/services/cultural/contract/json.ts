import { ContractError, fail } from './errors'

/**
 * Bounded strict JSON for package content. `JSON.parse` is never used on package bytes: it keeps the last of two
 * duplicate keys, accepts unbounded depth, floats and unsafe integers, and builds prototype-bearing objects.
 * Refused here: duplicate keys, `__proto__`, null, non-integers, -0, unsafe integers, lone surrogates, over-deep
 * nesting, over-long strings and arrays.
 */
export type Json = string | number | boolean | Json[] | { [k: string]: Json }
export interface JsonBounds { maxDepth: number; maxStringChars: number; maxArrayItems: number }

const ESC: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }

export function parseStrict(text: string, b: JsonBounds): Json {
  let i = 0
  const n = text.length
  const err = (code: ConstructorParameters<typeof ContractError>[0], msg: string): never => fail(code, `${msg} (offset ${i})`)
  const ws = () => { while (i < n) { const c = text.charCodeAt(i); if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) i++; else break } }

  const value = (depth: number): Json => {
    if (depth > b.maxDepth) err('DEPTH_EXCEEDED', 'nesting too deep')
    ws()
    if (i >= n) return err('PARSE_ERROR', 'unexpected end of input')
    const c = text[i]
    if (c === '{') return object(depth)
    if (c === '[') return array(depth)
    if (c === '"') return string()
    if (text.startsWith('true', i)) { i += 4; return true }
    if (text.startsWith('false', i)) { i += 5; return false }
    if (text.startsWith('null', i)) return err('SCHEMA_INVALID', 'null does not exist in this contract')
    if (c === '-' || (c >= '0' && c <= '9')) return number()
    return err('PARSE_ERROR', 'unexpected character')
  }

  const number = (): number => {
    const start = i
    if (text[i] === '-') i++
    if (text[i] === '0') i++
    else if (text[i] >= '1' && text[i] <= '9') { while (i < n && text[i] >= '0' && text[i] <= '9') i++ }
    else return err('PARSE_ERROR', 'malformed number')
    if (i < n && (text[i] === '.' || text[i] === 'e' || text[i] === 'E')) return err('SCHEMA_INVALID', 'only integers exist in this contract')
    const raw = text.slice(start, i)
    if (raw === '-0') return err('SCHEMA_INVALID', 'negative zero')
    const v = Number(raw)
    if (!Number.isSafeInteger(v)) return err('SCHEMA_INVALID', 'integer outside the safe range')
    return v
  }

  const string = (): string => {
    i++
    let out = ''
    let from = i
    for (;;) {
      if (i >= n) return err('PARSE_ERROR', 'unterminated string')
      const c = text.charCodeAt(i)
      if (c === 0x22) { out += text.slice(from, i); i++; break }
      if (c < 0x20) return err('PARSE_ERROR', 'raw control character in string')
      if (c === 0x5c) {
        out += text.slice(from, i)
        const e = text[i + 1]
        if (e === 'u') {
          const hex = text.slice(i + 2, i + 6)
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) return err('PARSE_ERROR', 'malformed \\u escape')
          out += String.fromCharCode(parseInt(hex, 16))
          i += 6
        } else if (e !== undefined && e in ESC) { out += ESC[e]; i += 2 } else return err('PARSE_ERROR', 'invalid escape')
        from = i
      } else i++
      if (out.length + (i - from) > b.maxStringChars) return err('STRING_TOO_LONG', 'string too long')
    }
    for (let k = 0; k < out.length; k++) {
      const c = out.charCodeAt(k)
      if (c >= 0xd800 && c <= 0xdbff) {
        const d = out.charCodeAt(k + 1)
        if (!(d >= 0xdc00 && d <= 0xdfff)) err('SCHEMA_INVALID', 'lone surrogate')
        k++
      } else if (c >= 0xdc00 && c <= 0xdfff) err('SCHEMA_INVALID', 'lone surrogate')
    }
    return out
  }

  const array = (depth: number): Json[] => {
    i++
    const out: Json[] = []
    ws()
    if (text[i] === ']') { i++; return out }
    for (;;) {
      out.push(value(depth + 1))
      if (out.length > b.maxArrayItems) err('SCHEMA_INVALID', 'array too long')
      ws()
      if (text[i] === ',') { i++; continue }
      if (text[i] === ']') { i++; return out }
      return err('PARSE_ERROR', 'expected , or ]')
    }
  }

  const object = (depth: number): { [k: string]: Json } => {
    i++
    const out: { [k: string]: Json } = Object.create(null)
    ws()
    if (text[i] === '}') { i++; return out }
    for (;;) {
      ws()
      if (text[i] !== '"') return err('PARSE_ERROR', 'expected a string key')
      const k = string()
      if (k === '__proto__') return err('SCHEMA_INVALID', '__proto__ key')
      if (Object.prototype.hasOwnProperty.call(out, k)) return err('DUPLICATE_KEY', `duplicate key ${JSON.stringify(k)}`)
      ws()
      if (text[i] !== ':') return err('PARSE_ERROR', 'expected :')
      i++
      out[k] = value(depth + 1)
      ws()
      if (text[i] === ',') { i++; continue }
      if (text[i] === '}') { i++; return out }
      return err('PARSE_ERROR', 'expected , or }')
    }
  }

  const v = value(0)
  ws()
  if (i < n) err('PARSE_ERROR', 'trailing data after the value')
  return v
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
/** Strict UTF-8: malformed sequences are refused (no replacement characters), a BOM is kept and then fails parsing. */
export function decodeUtf8(bytes: Uint8Array, what: string): string {
  try { return utf8.decode(bytes) } catch { return fail('PARSE_ERROR', `${what} is not valid UTF-8`) }
}

/** Canonical JSON (the contract's RFC 8785 subset): sorted keys, no whitespace, NFC strings, minimal escapes, safe integers. */
export function canonical(v: unknown): string {
  if (typeof v === 'string') return quote(v)
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v) || Object.is(v, -0)) fail('SCHEMA_INVALID', 'not a canonical integer')
    return String(v)
  }
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).sort().map((k) => {
      if (o[k] === undefined) fail('SCHEMA_INVALID', 'undefined value')
      return `${quote(k)}:${canonical(o[k])}`
    }).join(',')}}`
  }
  return fail('SCHEMA_INVALID', 'value not representable')
}

function quote(s: string): string {
  if (s.normalize('NFC') !== s) fail('NON_CANONICAL', 'string is not NFC')
  let out = '"'
  for (let k = 0; k < s.length; k++) {
    const c = s.charCodeAt(k)
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = s.charCodeAt(k + 1)
      if (!(d >= 0xdc00 && d <= 0xdfff)) fail('SCHEMA_INVALID', 'lone surrogate')
      out += s[k] + s[k + 1]; k++; continue
    }
    if (c >= 0xdc00 && c <= 0xdfff) fail('SCHEMA_INVALID', 'lone surrogate')
    if (c === 0x22) out += '\\"'
    else if (c === 0x5c) out += '\\\\'
    else if (c === 0x08) out += '\\b'
    else if (c === 0x0c) out += '\\f'
    else if (c === 0x0a) out += '\\n'
    else if (c === 0x0d) out += '\\r'
    else if (c === 0x09) out += '\\t'
    else if (c < 0x20) out += '\\u' + c.toString(16).padStart(4, '0')
    else out += s[k]
  }
  return out + '"'
}

const enc = new TextEncoder()
export const canonicalBytes = (v: unknown): Uint8Array => enc.encode(canonical(v))
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false
  return true
}
