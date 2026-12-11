import { guardEndpoint, EndpointRefused } from '../intel/providers/endpointGuard'

/**
 * The administration layer's outbound-request policy. There is one door and it is closed by default: no probe, rule,
 * action, digest or schedule sends anything off this machine (no telemetry, no notifications, no messaging, no cloud
 * upload). A purpose can be allowed only here, in code, with the exact origin it may reach, and a destination is still
 * checked by the same endpoint guard that confines model traffic (loopback, or an exactly approved origin).
 * A test scans the administration sources and fails if any of them reaches for the network without going through here.
 */
export interface OutboundPurpose { id: string; title: string; origins: readonly string[] }

/** Intentionally empty in Wave IX. Adding an entry is a reviewed code change. */
export const OUTBOUND_PURPOSES: readonly OutboundPurpose[] = []

export class OutboundDenied extends Error { constructor(readonly purpose: string, readonly reason: 'unknown_purpose' | 'origin_not_allowed' | 'refused') { super(`outbound request denied: ${reason}`) } }

/** Throws unless `purpose` is registered and `rawUrl` is exactly one of its origins and passes the endpoint guard. */
export function checkOutbound(purpose: string, rawUrl: string): URL {
  const p = OUTBOUND_PURPOSES.find((x) => x.id === purpose)
  if (!p) throw new OutboundDenied(purpose, 'unknown_purpose')
  let url: URL
  try { url = new URL(rawUrl) } catch { throw new OutboundDenied(purpose, 'refused') }
  if (!p.origins.includes(url.origin)) throw new OutboundDenied(purpose, 'origin_not_allowed')
  try { return guardEndpoint(url.origin).url } catch (e) { if (e instanceof EndpointRefused) throw new OutboundDenied(purpose, 'refused'); throw e }
}

export const outboundAllowed = (): boolean => OUTBOUND_PURPOSES.length > 0
