import http from 'http'
import https from 'https'
import { guardedLookup, type GuardedEndpoint } from './endpointGuard'
import { ProviderError } from './types'

/**
 * One bounded JSON POST to a guarded provider endpoint. Fixed path, no redirects, response size cap,
 * hard timeout, cancellation. Never logs bodies.
 */
export interface PostOptions { timeoutMs: number; maxResponseBytes: number; signal?: AbortSignal }

export function postJson(g: GuardedEndpoint, path: string, body: unknown, opts: PostOptions): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body))
    const lib = g.url.protocol === 'https:' ? https : http
    let settled = false
    const fail = (e: ProviderError) => { if (!settled) { settled = true; req.destroy(); reject(e) } }
    const req = lib.request({
      protocol: g.url.protocol, hostname: g.url.hostname.replace(/^\[|\]$/g, ''), port: g.url.port || undefined,
      path, method: 'POST', lookup: guardedLookup(g),
      headers: { 'content-type': 'application/json', 'content-length': payload.length, accept: 'application/json' },
    }, (res) => {
      const status = res.statusCode ?? 0
      if (status >= 300 && status < 400) { res.resume(); return fail(new ProviderError('blocked', 'Provider attempted a redirect; refused')) }
      // An on-demand model server answers 503 while its model is loading and 429 when its bounded queue is full: neither is a fault.
      if (status === 503) { res.resume(); return fail(new ProviderError('loading', 'Provider is loading its model')) }
      if (status === 429) { res.resume(); return fail(new ProviderError('busy', 'Provider is busy')) }
      if (status !== 200) { res.resume(); return fail(new ProviderError('unavailable', `Provider answered ${status}`)) }
      const declared = Number(res.headers['content-length'] ?? 0)
      if (declared > opts.maxResponseBytes) return fail(new ProviderError('invalid_response', 'Provider response too large'))
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (c: Buffer) => {
        size += c.length
        if (size > opts.maxResponseBytes) return fail(new ProviderError('invalid_response', 'Provider response too large'))
        chunks.push(c)
      })
      res.on('end', () => {
        if (settled) return
        settled = true
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch { reject(new ProviderError('invalid_response', 'Provider answered invalid JSON')) }
      })
      res.on('error', () => fail(new ProviderError('unavailable', 'Provider connection failed')))
    })
    req.on('error', (e: NodeJS.ErrnoException) => fail(new ProviderError(e.code === 'EBLOCKED' ? 'blocked' : 'unavailable', e.code === 'EBLOCKED' ? 'Destination refused' : 'Provider unreachable')))
    req.setTimeout(opts.timeoutMs, () => fail(new ProviderError('timeout', 'Provider timed out')))
    const onAbort = () => fail(new ProviderError('cancelled', 'Cancelled'))
    if (opts.signal) { if (opts.signal.aborted) return onAbort(); opts.signal.addEventListener('abort', onAbort, { once: true }) }
    req.end(payload)
  })
}
