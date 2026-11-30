import { and, eq } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { libraries, nodes, peerLibraryGrants } from '../../db/schema'
import { recordAuditEvent } from './auditEvents'
import type { FederationAuth } from './relationships'
import { terminatePeerStreams } from './activeStreams'

/**
 * Source-side sharing (Wave III Phase 1).
 *
 * The source Home decides, per Trusted Home relationship and per local library, what that
 * Home may do. Effective permission semantics:
 *
 *   - scoped peer  (relationship credential, `kind: 'peer'`): only libraries with a grant row.
 *       can_view  → library name, item metadata, artwork, availability
 *       can_play  → stream/playback authorisation and watch-progress exchange (implies can_view)
 *     No grant row → the library does not exist as far as that peer can tell: lists omit it,
 *     direct requests answer exactly like a missing item (404 / unavailable), nothing is audited
 *     into the response.
 *   - legacy Home-wide token (`kind: 'home'`): unscoped, as before Wave III. It authenticates the
 *     *Home*, not a relationship, so no per-peer policy can bind it. It is reported as such in
 *     diagnostics and is replaced by re-pairing through an invitation (docs/wave-iii/SHARING.md).
 *
 * Establishing trust never grants media access: a new relationship has zero grants.
 */

export type Need = 'view' | 'play'

export interface Grant {
  libraryId: string
  canView: boolean
  canPlay: boolean
  grantedAt: number
  updatedAt: number
}

/** Local libraries (ids) the caller may use for the given need. */
export function accessibleLibraryIds(db: DrizzleDB, localNodeId: string, auth: FederationAuth, need: Need): string[] {
  if (!auth) return []
  if (auth.kind === 'home') {
    return db.select({ id: libraries.id }).from(libraries).where(eq(libraries.node_id, localNodeId)).all().map((r) => r.id)
  }
  const rows = db
    .select({ id: libraries.id, v: peerLibraryGrants.can_view, p: peerLibraryGrants.can_play })
    .from(peerLibraryGrants)
    .innerJoin(libraries, eq(libraries.id, peerLibraryGrants.library_id))
    .where(and(eq(peerLibraryGrants.node_id, auth.nodeId), eq(libraries.node_id, localNodeId)))
    .all()
  return rows.filter((r) => (need === 'play' ? r.p === 1 : r.v === 1)).map((r) => r.id)
}

export function canAccessLibrary(db: DrizzleDB, localNodeId: string, auth: FederationAuth, libraryId: string, need: Need): boolean {
  if (!auth) return false
  if (auth.kind === 'home') {
    return !!db.select({ id: libraries.id }).from(libraries)
      .where(and(eq(libraries.id, libraryId), eq(libraries.node_id, localNodeId))).limit(1).all()[0]
  }
  const [row] = db
    .select({ v: peerLibraryGrants.can_view, p: peerLibraryGrants.can_play })
    .from(peerLibraryGrants)
    .innerJoin(libraries, eq(libraries.id, peerLibraryGrants.library_id))
    .where(and(
      eq(peerLibraryGrants.node_id, auth.nodeId),
      eq(peerLibraryGrants.library_id, libraryId),
      eq(libraries.node_id, localNodeId),
    ))
    .limit(1)
    .all()
  if (!row) return false
  return need === 'play' ? row.p === 1 : row.v === 1
}

/** Grants of a peer, newest policy first. */
export function listGrants(db: DrizzleDB, peerId: string): Grant[] {
  return db.select().from(peerLibraryGrants).where(eq(peerLibraryGrants.node_id, peerId)).all()
    .map((g) => ({ libraryId: g.library_id, canView: g.can_view === 1, canPlay: g.can_play === 1, grantedAt: g.granted_at, updatedAt: g.updated_at }))
}

export type GrantResult =
  | { ok: true; grant: Grant }
  | { ok: false; error: 'peer_not_found' | 'library_not_found' | 'not_scoped' | 'peer_revoked' }

/** A peer that sharing can be administered for: an invitation-established, un-revoked relationship. */
function scopedPeer(db: DrizzleDB, peerId: string) {
  const [peer] = db.select({ id: nodes.id, origin: nodes.pairing_origin, revoked: nodes.relationship_revoked_at })
    .from(nodes).where(eq(nodes.id, peerId)).limit(1).all()
  return peer
}

/**
 * Create or change a grant. `canPlay` implies `canView`; at least one must be set (use
 * `removeGrant` to withdraw access). Idempotent.
 */
export function setGrant(
  db: DrizzleDB,
  localNodeId: string,
  peerId: string,
  libraryId: string,
  perms: { canView?: boolean; canPlay?: boolean },
): GrantResult {
  const peer = scopedPeer(db, peerId)
  if (!peer) return { ok: false, error: 'peer_not_found' }
  if (peer.origin !== 'inbound_invite') return { ok: false, error: 'not_scoped' }
  if (peer.revoked !== null) return { ok: false, error: 'peer_revoked' }
  const [lib] = db.select({ id: libraries.id }).from(libraries)
    .where(and(eq(libraries.id, libraryId), eq(libraries.node_id, localNodeId))).limit(1).all()
  if (!lib) return { ok: false, error: 'library_not_found' }

  const canPlay = perms.canPlay === true
  const canView = canPlay || perms.canView !== false
  const now = Date.now()
  const [existing] = db.select().from(peerLibraryGrants)
    .where(and(eq(peerLibraryGrants.node_id, peerId), eq(peerLibraryGrants.library_id, libraryId))).limit(1).all()
  if (!existing) {
    db.insert(peerLibraryGrants).values({
      node_id: peerId, library_id: libraryId, can_view: canView ? 1 : 0, can_play: canPlay ? 1 : 0, granted_at: now, updated_at: now,
    }).run()
    recordAuditEvent(db, { action: 'sharing_grant_added', result: 'success', reasonCode: 'library_shared', nodeId: peerId, context: { libraryId, canPlay } })
  } else if ((existing.can_play === 1) !== canPlay || (existing.can_view === 1) !== canView) {
    db.update(peerLibraryGrants).set({ can_view: canView ? 1 : 0, can_play: canPlay ? 1 : 0, updated_at: now })
      .where(and(eq(peerLibraryGrants.node_id, peerId), eq(peerLibraryGrants.library_id, libraryId))).run()
    recordAuditEvent(db, { action: 'sharing_grant_changed', result: 'success', reasonCode: 'library_share_changed', nodeId: peerId, context: { libraryId, canPlay } })
  }
  return { ok: true, grant: { libraryId, canView, canPlay, grantedAt: existing?.granted_at ?? now, updatedAt: now } }
}

/** Withdraw a grant. Takes effect on the very next request. Idempotent; returns whether a grant existed. */
export function removeGrant(db: DrizzleDB, peerId: string, libraryId: string): boolean {
  const res = db.delete(peerLibraryGrants)
    .where(and(eq(peerLibraryGrants.node_id, peerId), eq(peerLibraryGrants.library_id, libraryId))).run()
  if (res.changes > 0) {
    // Withdrawal also ends transfers already under way for that library.
    terminatePeerStreams(peerId, libraryId)
    recordAuditEvent(db, { action: 'sharing_grant_removed', result: 'success', reasonCode: 'library_unshared', nodeId: peerId, context: { libraryId } })
  }
  return res.changes > 0
}

/** Withdraw every grant of a peer (relationship revocation). */
export function removeAllGrants(db: DrizzleDB, peerId: string): number {
  terminatePeerStreams(peerId)
  return db.delete(peerLibraryGrants).where(eq(peerLibraryGrants.node_id, peerId)).run().changes
}

/** Record that an authenticated peer asked for something it may not use. Fire-and-forget. */
export function auditSharingDenied(db: DrizzleDB, auth: FederationAuth, surface: string): void {
  if (auth?.kind !== 'peer') return
  recordAuditEvent(db, { action: 'sharing_access_denied', result: 'denied', reasonCode: 'library_not_shared', nodeId: auth.nodeId, context: { surface } })
}

/** Library ids among `ids` that the caller may use (preserves nothing but membership). */
export function filterAccessible(db: DrizzleDB, localNodeId: string, auth: FederationAuth, ids: string[], need: Need): Set<string> {
  if (ids.length === 0) return new Set()
  const allowed = new Set(accessibleLibraryIds(db, localNodeId, auth, need))
  return new Set(ids.filter((i) => allowed.has(i)))
}

