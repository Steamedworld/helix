import { canonical } from './json'
import { sha256Hex } from './crypto'
import { fail } from './errors'
import { assertState, type ConsumerState } from './consumer'

/**
 * Ledger anchor and availability (§9, revocation contract §6–§8). The anchor is a tiny monotonic record kept OUTSIDE
 * every Home backup. Restoring an older Home database rolls the ledger back; the anchor exposes that, and cultural
 * content is withheld (never shown possibly-revoked) until a current package is imported. Nothing here can disable
 * ordinary Helix functionality: the worst outcome is a status that says why cultural content is withheld.
 */
export interface LedgerAnchor {
  anchorVersion: 1; publisherId: string; packageId: string; highestSeenGeneration: number
  revocationCount: number; reinstatementCount: number; ledgerDigest: string
}

export function ledgerDigest(l: ConsumerState['ledger']): string {
  const pairs = (m: Record<string, unknown>) => Object.keys(m).sort().map((id) => [id, sha256Hex(canonical(m[id]))])
  return sha256Hex(canonical({ revocations: pairs(l.revocations), reinstatements: pairs(l.reinstatements) }))
}

export function anchorOf(s: ConsumerState): LedgerAnchor {
  assertState(s)
  return {
    anchorVersion: 1, publisherId: s.publisherId, packageId: s.packageId, highestSeenGeneration: s.highestSeenGeneration,
    revocationCount: Object.keys(s.ledger.revocations).length, reinstatementCount: Object.keys(s.ledger.reinstatements).length, ledgerDigest: ledgerDigest(s.ledger),
  }
}

export function assertAnchor(a: unknown): asserts a is LedgerAnchor {
  const o = a as LedgerAnchor
  const ok = !!o && o.anchorVersion === 1 && typeof o.publisherId === 'string' && typeof o.packageId === 'string'
    && Number.isSafeInteger(o.highestSeenGeneration) && o.highestSeenGeneration >= 0 && Number.isSafeInteger(o.revocationCount)
    && Number.isSafeInteger(o.reinstatementCount) && typeof o.ledgerDigest === 'string' && /^[0-9a-f]{64}$/.test(o.ledgerDigest)
  if (!ok) fail('STATE_INVALID', 'ledger anchor is malformed')
}

export type RestoreStatus = 'CURRENT' | 'ANCHOR_MISSING' | 'FOREIGN_ANCHOR' | 'RESTORED_OLDER' | 'LEDGER_DIVERGED'
export interface RestoreAssessment { status: RestoreStatus; reason: string }

export function assess(s: ConsumerState, a: LedgerAnchor | undefined): RestoreAssessment {
  assertState(s)
  if (s.highestSeenGeneration === 0 && !a) return { status: 'CURRENT', reason: 'nothing has been imported' }
  if (!a) return { status: 'ANCHOR_MISSING', reason: 'the ledger anchor is missing, so the current revocation state cannot be established' }
  assertAnchor(a)
  if (a.publisherId !== s.publisherId || a.packageId !== s.packageId) return { status: 'FOREIGN_ANCHOR', reason: 'the anchor belongs to another package stream' }
  const revs = Object.keys(s.ledger.revocations).length, reis = Object.keys(s.ledger.reinstatements).length
  if (s.highestSeenGeneration < a.highestSeenGeneration || revs < a.revocationCount || reis < a.reinstatementCount) {
    return { status: 'RESTORED_OLDER', reason: `the stored state (generation ${s.highestSeenGeneration}) is behind the anchor (generation ${a.highestSeenGeneration}): an older Home was restored` }
  }
  if (s.highestSeenGeneration === a.highestSeenGeneration && (revs !== a.revocationCount || reis !== a.reinstatementCount || ledgerDigest(s.ledger) !== a.ledgerDigest)) {
    return { status: 'LEDGER_DIVERGED', reason: 'the stored ledger differs from the anchor at the same generation' }
  }
  return { status: 'CURRENT', reason: 'the stored state is at or ahead of the anchor' }
}

/** The next anchor for a durably committed state. Monotonic: it never moves backwards. */
export function advanceAnchor(a: LedgerAnchor | undefined, s: ConsumerState): LedgerAnchor {
  const next = anchorOf(s)
  if (!a) return next
  assertAnchor(a)
  const r = assess(s, a)
  if (r.status === 'RESTORED_OLDER' || r.status === 'FOREIGN_ANCHOR' || r.status === 'LEDGER_DIVERGED') fail('ANCHOR_REGRESSION', `refusing to move the anchor backwards: ${r.reason}`)
  return next
}

export type Availability = 'UNINITIALISED' | 'AVAILABLE' | 'EXPIRED' | 'RECONCILIATION_REQUIRED'
export interface AvailabilityReport {
  status: Availability
  /** Cultural content may be shown only when AVAILABLE. */
  cultureAvailable: boolean
  /** Always true: a cultural failure never disables ordinary Helix functionality. */
  hostUnaffected: true
  reason: string
  restore: RestoreAssessment
  /** AVAILABLE means "as of this package": revocations published later are unknown until a newer package is imported. */
  freshness?: { generation: number; asOfPublishedAt: string; expiresAt?: string }
}

export function availability(s: ConsumerState, o: { anchor: LedgerAnchor | undefined; active: { generation: number; publishedAt: string; expiresAt?: string } | undefined; now: Date }): AvailabilityReport {
  const restore = assess(s, o.anchor)
  if (s.activeGeneration === 0 || !o.active) return { status: 'UNINITIALISED', cultureAvailable: false, hostUnaffected: true, reason: 'no cultural package is active', restore }
  if (restore.status !== 'CURRENT') return { status: 'RECONCILIATION_REQUIRED', cultureAvailable: false, hostUnaffected: true, reason: `cultural content is withheld until a current package is imported: ${restore.reason}`, restore }
  if (o.active.generation !== s.activeGeneration) return { status: 'RECONCILIATION_REQUIRED', cultureAvailable: false, hostUnaffected: true, reason: 'the stored active content does not match the state; re-import the package', restore }
  const freshness = { generation: o.active.generation, asOfPublishedAt: o.active.publishedAt, ...(o.active.expiresAt !== undefined ? { expiresAt: o.active.expiresAt } : {}) }
  if (o.active.expiresAt !== undefined && Date.parse(o.active.expiresAt) <= o.now.getTime()) {
    return { status: 'EXPIRED', cultureAvailable: false, hostUnaffected: true, reason: `the active package expired at ${o.active.expiresAt}; import a newer package`, restore, freshness }
  }
  return { status: 'AVAILABLE', cultureAvailable: true, hostUnaffected: true, reason: 'current as of the active package; later revocations are unknown until a newer package is imported', restore, freshness }
}
