import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { and, eq, isNull } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { nodes, trustedHomeInvites } from '../../db/schema'
import { recordAuditEvent, type AuditReasonCode } from './auditEvents'
import { removeAllGrants } from './sharing'
import { terminatePeerStreams } from './activeStreams'

/**
 * Trusted Home relationship credentials.
 *
 * An invitation is temporary authorisation to establish trust; it is never used to
 * call the federation API. Redeeming it creates a *relationship*: a peer row on the
 * source Home with its own 256-bit random credential, stored only as a SHA-256 hash
 * (the raw value is returned once, to the redeemer, and kept by it encrypted).
 *
 * Authentication outcomes:
 *   - 'home'  legacy Home-wide federation token (manual pairing) — unchanged behaviour
 *   - 'peer'  a relationship credential — bound to exactly one peer node
 *
 * Nothing here logs, audits or returns credential material other than the single
 * redemption response.
 */

/** Window after redemption in which a lost response can be recovered, if never used. */
export const REDEMPTION_RECOVERY_WINDOW_MS = 10 * 60 * 1000
export const MAX_REDEMPTION_RECOVERIES = 3
/** A rotation's proposed credential is honoured for confirmation for this long, then discarded. */
export const ROTATION_WINDOW_MS = 15 * 60 * 1000

const NODE_ID_RE = /^[0-9a-fA-F-]{16,64}$/
const PROOF_RE = /^[0-9a-f]{32,128}$/

export function hashCredential(raw: string): string {
  return createHash('sha256').update(raw).digest('hex')
}

export function newCredential(): string {
  return randomBytes(32).toString('hex')
}

function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex')
  const y = Buffer.from(b, 'hex')
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y)
}

// ─── Authentication ───────────────────────────────────────────────────────────

export type FederationAuth =
  | { kind: 'home' }
  | { kind: 'peer'; nodeId: string }
  | null

export function authenticateFederationCredential(db: DrizzleDB, localNodeId: string, raw: string): FederationAuth {
  const hash = hashCredential(raw)
  const [local] = db.select({ h: nodes.federation_token_hash }).from(nodes).where(eq(nodes.id, localNodeId)).limit(1).all()
  if (local?.h && safeEqualHex(local.h, hash)) return { kind: 'home' }

  const [peer] = db
    .select({ id: nodes.id, h: nodes.federation_token_hash, confirmed: nodes.credential_confirmed_at })
    .from(nodes)
    .where(and(
      eq(nodes.federation_token_hash, hash),
      eq(nodes.pairing_origin, 'inbound_invite'),
      eq(nodes.kind, 'remote'),
      isNull(nodes.relationship_revoked_at),
    ))
    .limit(1)
    .all()
  if (!peer || !peer.h || !safeEqualHex(peer.h, hash)) return null
  if (peer.confirmed === null) {
    // First successful use closes the lost-response recovery window.
    db.update(nodes).set({ credential_confirmed_at: Date.now() }).where(eq(nodes.id, peer.id)).run()
  }
  return { kind: 'peer', nodeId: peer.id }
}

// ─── Redemption ───────────────────────────────────────────────────────────────

export interface RedeemInput {
  rawInviteToken: string
  nodeId: unknown
  homeName: unknown
  address: unknown
  proof: unknown
}

export type RedeemDenial = 'invalid' | 'expired' | 'revoked' | 'used' | 'already_connected' | 'bad_request'

export type RedeemResult =
  | { ok: true; credential: string; callerNodeId: string; recovered: boolean }
  | { ok: false; denial: RedeemDenial }

const DENIAL_REASON: Record<RedeemDenial, AuditReasonCode> = {
  invalid: 'invite_denied_invalid',
  expired: 'invite_denied_expired',
  revoked: 'invite_denied_revoked',
  used: 'invite_denied_used',
  already_connected: 'invite_denied_already_connected',
  bad_request: 'invite_denied_bad_request',
}

function cleanName(v: unknown): string {
  // Collapse control characters (code points < 32 and DEL) so a name can never carry terminal/log tricks.
  const s = typeof v === 'string'
    ? Array.from(v).map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? ' ' : c)).join('').trim().slice(0, 80)
    : ''
  return s || 'Trusted Home'
}

function cleanAddress(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim() || v.length > 300) return null
  try {
    const u = new URL(v.trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    // Never store credentials embedded in a URL. The source never dials this address.
    if (u.username || u.password) return null
    return u.origin
  } catch {
    return null
  }
}

function deny(db: DrizzleDB, denial: RedeemDenial): RedeemResult {
  recordAuditEvent(db, { action: 'invite_redemption_denied', result: 'denied', reasonCode: DENIAL_REASON[denial] })
  return { ok: false, denial }
}

/**
 * Redeem an invitation: atomically claim it and create the peer relationship + credential.
 *
 * Single-use is enforced by a conditional UPDATE (used_at IS NULL …) inside one
 * transaction with the peer insert, so two concurrent redemptions cannot both succeed and
 * a failed insert (e.g. node id already connected) leaves the invitation unused.
 *
 * A lost response is recoverable only by the same redeemer (same node id and same
 * redemption proof), only before the credential was ever used, only within a short
 * window and a few times — and recovery rotates to a *new* credential (the old one is
 * invalidated); a stored hash can never be turned back into a credential.
 */
export function redeemInvite(db: DrizzleDB, localNodeId: string, input: RedeemInput): RedeemResult {
  const { rawInviteToken } = input
  // Request shape is validated *after* the invitation's own state, so an unknown, revoked,
  // expired or used invitation is always reported as such.
  const validBody =
    typeof input.nodeId === 'string' && NODE_ID_RE.test(input.nodeId) && input.nodeId !== localNodeId &&
    typeof input.proof === 'string' && PROOF_RE.test(input.proof)
  const peerId = validBody ? (input.nodeId as string) : ''
  const proofHash = validBody ? hashCredential(input.proof as string) : ''
  const tokenHash = hashCredential(rawInviteToken)
  const now = Date.now()

  type Outcome = RedeemResult & { audit?: 'redeemed' | 'recovered' }
  let outcome: Outcome
  try {
    outcome = db.transaction((tx): Outcome => {
      const [invite] = tx.select().from(trustedHomeInvites).where(eq(trustedHomeInvites.token_hash, tokenHash)).limit(1).all()
      if (!invite) return { ok: false, denial: 'invalid' }
      if (invite.revoked_at !== null) return { ok: false, denial: 'revoked' }
      if (invite.expires_at !== null && invite.expires_at < now) return { ok: false, denial: 'expired' }

      if (invite.used_at !== null) {
        // Bounded lost-response recovery.
        const [peer] = tx.select().from(nodes).where(eq(nodes.id, invite.redeemed_node_id ?? '')).limit(1).all()
        const sameRedeemer = validBody && invite.redeemed_node_id === peerId && !!invite.redemption_proof_hash && safeEqualHex(invite.redemption_proof_hash, proofHash)
        if (
          sameRedeemer && peer && peer.pairing_origin === 'inbound_invite' &&
          peer.relationship_revoked_at === null && peer.credential_confirmed_at === null &&
          now - invite.used_at <= REDEMPTION_RECOVERY_WINDOW_MS &&
          peer.redemption_recoveries < MAX_REDEMPTION_RECOVERIES
        ) {
          const credential = newCredential()
          tx.update(nodes).set({
            federation_token_hash: hashCredential(credential),
            credential_issued_at: now,
            redemption_recoveries: peer.redemption_recoveries + 1,
            updated_at: new Date(now).toISOString(),
          }).where(eq(nodes.id, peer.id)).run()
          return { ok: true, credential, callerNodeId: peer.id, recovered: true, audit: 'recovered' }
        }
        return { ok: false, denial: 'used' }
      }

      if (!validBody) return { ok: false, denial: 'bad_request' }

      // Atomic claim.
      const claimed = tx.update(trustedHomeInvites).set({
        used_at: now,
        updated_at: now,
        used_by_home_name: cleanName(input.homeName),
        used_by_address: cleanAddress(input.address),
        redeemed_node_id: peerId,
        redemption_proof_hash: proofHash,
      }).where(and(
        eq(trustedHomeInvites.id, invite.id),
        isNull(trustedHomeInvites.used_at),
        isNull(trustedHomeInvites.revoked_at),
      )).run()
      if (claimed.changes !== 1) return { ok: false, denial: 'used' }

      const [existing] = tx.select({ id: nodes.id }).from(nodes).where(eq(nodes.id, peerId)).limit(1).all()
      if (existing) throw new AlreadyConnected()

      const credential = newCredential()
      const iso = new Date(now).toISOString()
      tx.insert(nodes).values({
        id: peerId,
        name: cleanName(input.homeName),
        kind: 'remote',
        base_url: cleanAddress(input.address),
        status: 'unknown',
        federation_token_hash: hashCredential(credential),
        pairing_origin: 'inbound_invite',
        credential_issued_at: now,
        created_at: iso,
        updated_at: iso,
      }).run()
      return { ok: true, credential, callerNodeId: peerId, recovered: false, audit: 'redeemed' }
    })
  } catch (e) {
    if (e instanceof AlreadyConnected) return deny(db, 'already_connected')
    return deny(db, 'invalid')
  }

  if (!outcome.ok) return deny(db, outcome.denial)
  if (outcome.audit === 'redeemed') {
    recordAuditEvent(db, { action: 'invite_redeemed', result: 'success', reasonCode: 'invite_redeemed', nodeId: outcome.callerNodeId })
    recordAuditEvent(db, { action: 'relationship_established', result: 'success', reasonCode: 'relationship_established', nodeId: outcome.callerNodeId })
  } else {
    recordAuditEvent(db, { action: 'relationship_credential_rotated', result: 'success', reasonCode: 'credential_recovered', nodeId: outcome.callerNodeId })
  }
  return { ok: true, credential: outcome.credential, callerNodeId: outcome.callerNodeId, recovered: outcome.recovered }
}

class AlreadyConnected extends Error {}

// ─── Revocation ───────────────────────────────────────────────────────────────

/** Revoke an invitation-established relationship. Idempotent. Returns false if not such a peer. */
export function revokeRelationship(db: DrizzleDB, nodeId: string, by: 'admin' | 'peer'): boolean {
  const [peer] = db.select({ id: nodes.id, revoked: nodes.relationship_revoked_at }).from(nodes)
    .where(and(eq(nodes.id, nodeId), eq(nodes.pairing_origin, 'inbound_invite'))).limit(1).all()
  if (!peer) return false
  if (peer.revoked === null) {
    const now = Date.now()
    db.update(nodes).set({
      federation_token_hash: null,
      relationship_revoked_at: now,
      status: 'offline',
      updated_at: new Date(now).toISOString(),
    }).where(eq(nodes.id, nodeId)).run()
    removeAllGrants(db, nodeId)
    terminatePeerStreams(nodeId)
    // A revoked relationship also forgets any rotation in flight.
    db.update(nodes).set({ pending_credential_hash: null, pending_credential_expires_at: null }).where(eq(nodes.id, nodeId)).run()
    recordAuditEvent(db, {
      action: 'relationship_revoked', result: 'success',
      reasonCode: by === 'admin' ? 'relationship_revoked_by_admin' : 'relationship_revoked_by_peer',
      nodeId,
    })
  }
  return true
}

// ─── Rotation (source side) ───────────────────────────────────────────────────

/**
 * Phase 1 — propose a replacement credential for an established, un-revoked relationship.
 *
 * The current credential stays fully valid. The proposal can only be used to *confirm* (it does
 * not authenticate catalog, playback or progress), and it expires after ROTATION_WINDOW_MS.
 * A newer proposal replaces an older, unconfirmed one (last writer wins; the loser's
 * confirmation is refused and it simply retries).
 */
export function beginRotation(db: DrizzleDB, peerId: string): { credential: string; expiresAt: number } | null {
  const now = Date.now()
  const credential = newCredential()
  const expiresAt = now + ROTATION_WINDOW_MS
  const res = db.update(nodes).set({
    pending_credential_hash: hashCredential(credential),
    pending_credential_expires_at: expiresAt,
    updated_at: new Date(now).toISOString(),
  }).where(and(
    eq(nodes.id, peerId),
    eq(nodes.pairing_origin, 'inbound_invite'),
    isNull(nodes.relationship_revoked_at),
  )).run()
  if (res.changes !== 1) return null
  recordAuditEvent(db, { action: 'credential_rotation_started', result: 'success', reasonCode: 'rotation_started', nodeId: peerId })
  return { credential, expiresAt }
}

/**
 * Phase 2 — the peer proves it holds the proposed credential. In one conditional UPDATE the
 * proposal becomes the credential and the superseded one stops authenticating. Replaying the
 * confirmation with the now-active credential is harmless (idempotent) for the same window.
 */
export function confirmRotation(db: DrizzleDB, raw: string): { nodeId: string } | null {
  const hash = hashCredential(raw)
  const now = Date.now()
  const outcome = db.transaction((tx): { nodeId: string; fresh: boolean } | null => {
    const [pending] = tx.select({ id: nodes.id, exp: nodes.pending_credential_expires_at }).from(nodes).where(and(
      eq(nodes.pending_credential_hash, hash),
      eq(nodes.pairing_origin, 'inbound_invite'),
      isNull(nodes.relationship_revoked_at),
    )).limit(1).all()
    if (pending && pending.exp !== null && pending.exp >= now) {
      const res = tx.update(nodes).set({
        federation_token_hash: hash,
        pending_credential_hash: null,
        pending_credential_expires_at: null,
        credential_rotated_at: now,
        credential_confirmed_at: now,
        updated_at: new Date(now).toISOString(),
      }).where(and(eq(nodes.id, pending.id), eq(nodes.pending_credential_hash, hash))).run()
      return res.changes === 1 ? { nodeId: pending.id, fresh: true } : null
    }
    const [active] = tx.select({ id: nodes.id, rotated: nodes.credential_rotated_at }).from(nodes).where(and(
      eq(nodes.federation_token_hash, hash),
      eq(nodes.pairing_origin, 'inbound_invite'),
      isNull(nodes.relationship_revoked_at),
    )).limit(1).all()
    if (active && active.rotated !== null && now - active.rotated <= ROTATION_WINDOW_MS) return { nodeId: active.id, fresh: false }
    return null
  })
  if (!outcome) return null
  if (outcome.fresh) recordAuditEvent(db, { action: 'credential_rotation_confirmed', result: 'success', reasonCode: 'rotation_confirmed', nodeId: outcome.nodeId })
  return { nodeId: outcome.nodeId }
}
