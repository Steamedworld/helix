import { isIP } from 'net'
import type { LookupFunction } from 'net'
import { lookup as dnsLookup } from 'dns'

/**
 * Where model traffic may go. A provider endpoint is an ORIGIN chosen by an administrator (never by
 * a model, a member, or catalog data) and the request path is fixed by the driver. Two modes:
 *
 *  - loopback: host is localhost or a loopback IP literal, and every address it resolves to is loopback;
 *  - lan: only when an administrator has approved the EXACT endpoint string and pinned one IP address
 *    together with a disclosure policy. RFC1918 ranges are not trusted by themselves. The connection is
 *    made only to the pinned IP (DNS rebinding cannot change the destination).
 *
 * Redirects are never followed (see httpClient). Anything else is refused before a socket opens.
 */
export interface LanApproval {
  endpoint: string
  ip: string
  /** What the administrator agreed may be sent. Phase 1 only discloses catalog text and search queries. */
  disclosure: 'catalog-text-and-queries'
  approvedAt: string
}

export type EndpointMode = 'loopback' | 'lan'

export class EndpointRefused extends Error {}

export function isLoopbackAddress(ip: string): boolean {
  const v = isIP(ip)
  if (v === 4) return ip.split('.')[0] === '127'
  if (v === 6) return ip === '::1' || /^::ffff:127\./i.test(ip)
  return false
}

export interface GuardedEndpoint {
  url: URL
  mode: EndpointMode
  /** Exact string that was approved/validated. */
  endpoint: string
  pinnedIp: string | null
}

export function guardEndpoint(raw: string, lan?: LanApproval | null): GuardedEndpoint {
  let url: URL
  try { url = new URL(raw) } catch { throw new EndpointRefused('Endpoint is not a valid URL') }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new EndpointRefused('Endpoint must be http or https')
  if (url.username || url.password) throw new EndpointRefused('Endpoint must not contain credentials')
  if (url.search || url.hash) throw new EndpointRefused('Endpoint must not contain a query or fragment')
  if (url.pathname !== '/' && url.pathname !== '') throw new EndpointRefused('Endpoint must be an origin without a path')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || isLoopbackAddress(host)) {
    return { url, mode: 'loopback', endpoint: url.origin, pinnedIp: null }
  }
  if (lan && lan.endpoint === url.origin && isIP(lan.ip) && lan.disclosure === 'catalog-text-and-queries') {
    if (isIP(host) && host !== lan.ip) throw new EndpointRefused('Endpoint address does not match the approved address')
    return { url, mode: 'lan', endpoint: url.origin, pinnedIp: lan.ip }
  }
  throw new EndpointRefused('Only loopback endpoints, or a LAN endpoint explicitly approved by an administrator, may receive model traffic')
}

/** A dns lookup that can only ever return an allowed address (checked at connection time). */
export function guardedLookup(g: GuardedEndpoint): LookupFunction {
  return (hostname, options, cb) => {
    const done = cb as (err: NodeJS.ErrnoException | null, address: string | Array<{ address: string; family: number }>, family?: number) => void
    const wantAll = typeof options === 'object' && (options as { all?: boolean }).all
    const reply = (address: string) => (wantAll ? done(null, [{ address, family: isIP(address) }]) : done(null, address, isIP(address)))
    if (g.pinnedIp) return reply(g.pinnedIp)
    const bare = hostname.replace(/^\[|\]$/g, '')
    if (isIP(bare)) return isLoopbackAddress(bare) ? reply(bare) : done(Object.assign(new Error('blocked'), { code: 'EBLOCKED' }) as NodeJS.ErrnoException, '')
    dnsLookup(hostname, { all: true }, (err, addrs) => {
      if (err) return done(err, '')
      const bad = addrs.find((a) => !isLoopbackAddress(a.address))
      if (bad || addrs.length === 0) return done(Object.assign(new Error('blocked'), { code: 'EBLOCKED' }) as NodeJS.ErrnoException, '')
      reply(addrs[0].address)
    })
  }
}
