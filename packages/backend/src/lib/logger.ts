import pino, { type DestinationStream, type Logger } from 'pino'
import { config } from '../config'

/**
 * Names whose values are never logged, wherever they appear in a log object (pino redaction).
 * Defence in depth: call sites are not supposed to log these at all.
 */
export const REDACT_PATHS = [
  'authorization', 'cookie', 'req.headers.authorization', 'req.headers.cookie',
  'headers.authorization', 'headers.cookie',
  'token', 'credential', 'secret', 'password', 'proof', 'invite',
  '*.token', '*.credential', '*.secret', '*.password', '*.proof', '*.invite', '*.authorization',
  'viewerIdentityHash', '*.viewerIdentityHash', 'remote_viewer_hash', '*.remote_viewer_hash',
]

function make(dest?: DestinationStream, level?: string): Logger {
  const base = {
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
  }
  if (dest) return pino({ ...base, level: level ?? 'info' }, dest)
  return pino(
    config.nodeEnv === 'development'
      ? { ...base, level: level ?? 'info', transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } } }
      : { ...base, level: level ?? 'warn' }
  )
}

let current: Logger = make()

/** The process logger. A thin delegate so tests can capture output (see setLogDestinationForTests). */
export const logger: Logger = new Proxy({} as Logger, {
  get(_t, prop) {
    const v = (current as unknown as Record<string | symbol, unknown>)[prop]
    return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(current) : v
  },
})

/** Test hook: send every service log line to `dest` at `level` (default: the most verbose). */
export function setLogDestinationForTests(dest: DestinationStream | null, level = 'trace'): void {
  current = dest ? make(dest, level) : make()
}

const SENSITIVE_QUERY = /^(token|sig|signature|invite|secret|key|code|proof|credential|access_token|api_key)$/i

/** Remove secret-bearing query parameter values from a request URL before it is logged. */
export function redactUrl(url: string | undefined): string | undefined {
  if (!url) return url
  const q = url.indexOf('?')
  if (q < 0) return url
  const params = url.slice(q + 1).split('&').map((kv) => {
    const eq = kv.indexOf('=')
    const k = eq < 0 ? kv : kv.slice(0, eq)
    let name = k
    try { name = decodeURIComponent(k) } catch { /* keep raw */ }
    return SENSITIVE_QUERY.test(name) ? `${k}=[redacted]` : kv
  })
  return `${url.slice(0, q)}?${params.join('&')}`
}
