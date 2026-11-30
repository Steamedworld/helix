import { eq } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { nodes } from '../../db/schema'
import { decryptApiKey } from '../integrations/encryption'

/**
 * Live source health for playback selection (Wave III phase 3).
 *
 * Catalog availability and `nodes.status` are last-known facts. Before a remote copy is chosen
 * for failover, a bounded check asks the source Home itself whether *this* viewer may play *this*
 * item right now (`GET /federation/media/:id/availability`): reachability, authorization state
 * (relationship valid, library shared with play), media availability on disk, and playback
 * support are all answered by that one call, so no stale catalog fact is trusted.
 *
 * Bounds: stored base_url only (no SSRF surface), 3 s timeout, no redirects, at most
 * MAX_PROBES_PER_CALL probes per request, results cached (15 s healthy / 10 s otherwise), and a
 * per-Home circuit breaker (3 consecutive failures → 60 s of no probing).
 */

export type SourceHealth =
  | 'healthy'        // reachable, authorised, media present
  | 'unreachable'    // could not connect / timed out / server error
  | 'unauthorized'   // the source no longer accepts this relationship's credential
  | 'unavailable'    // reachable, but not playable for this viewer (missing file, or not shared)
  | 'unchecked'      // the source cannot answer (older Helix) — last known state only
  | 'cooling_down'   // recent failures: not probed again yet

export interface HealthResult { health: SourceHealth; checkedAt: number; cached: boolean }

export const MAX_PROBES_PER_CALL = 4
const TIMEOUT_MS = 3000
const TTL_OK_MS = 15_000
const TTL_BAD_MS = 10_000
const BREAKER_THRESHOLD = 3
const BREAKER_OPEN_MS = 60_000

const cache = new Map<string, { at: number; health: SourceHealth }>()
const breaker = new Map<string, { failures: number; openUntil: number }>()

/** Test hook. */
export function resetSourceHealthState(): void { cache.clear(); breaker.clear() }

export async function probeRemoteItem(
  db: DrizzleDB, dataDir: string, nodeId: string, remoteItemId: string, now = Date.now(),
  opts?: { /** Ignore cached answers: used when playback just failed and stale "healthy" would mislead. */ fresh?: boolean },
): Promise<HealthResult> {
  const key = `${nodeId}:${remoteItemId}`
  const hit = opts?.fresh ? undefined : cache.get(key)
  if (hit && now - hit.at < (hit.health === 'healthy' ? TTL_OK_MS : TTL_BAD_MS)) return { health: hit.health, checkedAt: hit.at, cached: true }

  const b = breaker.get(nodeId)
  if (b && b.openUntil > now) return { health: 'cooling_down', checkedAt: now, cached: false }

  const [node] = db.select().from(nodes).where(eq(nodes.id, nodeId)).limit(1).all()
  if (!node || node.kind !== 'remote' || !node.base_url || !node.api_token_encrypted) {
    return { health: 'unchecked', checkedAt: now, cached: false }
  }

  let health: SourceHealth
  try {
    const credential = decryptApiKey(node.api_token_encrypted, dataDir)
    const res = await fetch(`${node.base_url}/api/v1/federation/media/${encodeURIComponent(remoteItemId)}/availability`, {
      headers: { Authorization: `Bearer ${credential}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    })
    if (res.status === 401 || res.status === 403) health = 'unauthorized'
    else if (res.status === 404) health = 'unchecked' // source predates the availability endpoint
    else if (!res.ok) health = 'unreachable'
    else {
      const body = (await res.json().catch(() => null)) as { data?: { available?: unknown } } | null
      health = body?.data?.available === true ? 'healthy' : 'unavailable'
    }
  } catch {
    health = 'unreachable'
  }

  // Circuit breaker and last-known node state follow what was just observed.
  if (health === 'unreachable') {
    const failures = (b?.failures ?? 0) + 1
    breaker.set(nodeId, { failures, openUntil: failures >= BREAKER_THRESHOLD ? now + BREAKER_OPEN_MS : 0 })
    db.update(nodes).set({ status: 'offline', updated_at: new Date(now).toISOString() }).where(eq(nodes.id, nodeId)).run()
  } else if (health !== 'unchecked') {
    breaker.delete(nodeId)
    db.update(nodes).set({ status: 'online', last_seen_at: now, updated_at: new Date(now).toISOString() }).where(eq(nodes.id, nodeId)).run()
  }
  cache.set(key, { at: now, health })
  return { health, checkedAt: now, cached: false }
}
