import type { FastifyInstance } from 'fastify'
import { eq, and, inArray, desc, sql } from 'drizzle-orm'
import { nodes, mediaItems, mediaFiles, libraries, libraryPermissions, users, trustedHomeAuditEvents, pendingRemoteRevocations, legacyRetirements } from '../db/schema'
import { ok, err } from '../lib/response'
import type { DrizzleDB } from '../db/client'
import { makeRequireAdmin, makeRequireAuth } from '../middleware/auth'
import { encryptApiKey, decryptApiKey } from '../services/integrations/encryption'
import { checkRemoteHealth } from '../services/federation/healthCheck'
import { syncRemoteNode } from '../services/federation/catalogSync'
import { syncInProgress } from '../services/federation/trustedHomeSyncScheduler'
import { classifySyncError } from '../services/federation/syncErrorClassifier'
import { canViewLibrary, canPlayLibrary } from '../lib/permissions'
import { fetchRemoteCapabilities, type NodeCapabilities } from '../services/federation/capabilities'
import { isLoopbackUrl, isPrivateUrl, config, resolvePlaybackRefreshSecret, resolveViewerIdentitySecret, resolveViewerIdentityPreviousSecret } from '../config'
import { deriveViewerIdentityHash } from '../services/federation/viewerIdentity'
import {
  signPlaybackRefreshToken,
  verifyPlaybackRefreshToken,
  deriveSessionBinding,
} from '../services/federation/playbackRefreshToken'
import { COOKIE_NAME } from '../middleware/auth'
import { recordAuditEvent } from '../services/federation/auditEvents'
import { revokeRelationship, authenticateFederationCredential } from '../services/federation/relationships'
import { listGrants, setGrant, removeGrant } from '../services/federation/sharing'
import { rotateCredential, revokeAtSource, retryRevocation } from '../services/federation/credentialLifecycle'

type NodeRow = typeof nodes.$inferSelect

/**
 * Safe, plain state label for a relationship credential (no secrets, no addresses).
 *   active · rotation_in_progress · rotation_failed · revoked · credential_rejected · legacy
 * (`disconnect_pending` belongs to disconnected Homes: see GET /nodes/pending-revocations.)
 */
export type CredentialState = 'active' | 'rotation_in_progress' | 'rotation_failed' | 'revoked' | 'credential_rejected' | 'legacy'
export function credentialStateOf(node: NodeRow, now = Date.now()): CredentialState | null {
  if (node.kind !== 'remote') return null
  if (node.pairing_origin === 'inbound_invite') {
    if (node.relationship_revoked_at !== null) return 'revoked'
    if (node.pending_credential_hash && (node.pending_credential_expires_at ?? 0) >= now) return 'rotation_in_progress'
    return 'active'
  }
  if (node.pairing_origin === 'invite') {
    if (node.rotation_state === 'in_progress') return 'rotation_in_progress'
    if (node.rotation_state === 'failed') return 'rotation_failed'
    if (node.last_sync_error_code === 'auth_failed') return 'credential_rejected'
    return 'active'
  }
  return 'legacy'
}

function sanitizeNode(node: NodeRow) {
  const {
    api_token_encrypted: _t, federation_token_hash: _h, capabilities_json: _c,
    // Rotation internals: never in a browser response (the encrypted value is a live credential).
    pending_token_encrypted: _pt, pending_credential_hash: _ph, pending_credential_expires_at: _pe,
    ...rest
  } = node
  const capabilities = node.capabilities_json
    ? (() => { try { return JSON.parse(node.capabilities_json) } catch { return null } })()
    : null

  // Build lastPlaybackIssue diagnostic — MUST NOT include token, Authorization,
  // remote URL, upstream response body, stack trace, or file path.
  // Only expose when there is an active issue (code is non-null).
  const lastPlaybackIssue = node.last_playback_issue_code
    ? {
        at: node.last_playback_issue_at ?? new Date().toISOString(),
        mode: node.last_playback_issue_mode ?? 'trusted_home_proxy',
        code: node.last_playback_issue_code as
          | 'remote_unreachable'
          | 'remote_unauthorized'
          | 'range_failed'
          | 'proxy_disabled'
          | 'unknown',
        safeMessage: node.last_playback_issue_message ?? 'Playback from Remote Home failed.',
      }
    : null

  return {
    ...rest,
    has_federation_token:
      node.kind === 'local' ? !!node.federation_token_hash : !!node.api_token_encrypted,
    // Invitation-established relationships: 'inbound' = this Home is the source (the peer calls us),
    // 'outbound' = this Home redeemed an invite. Never includes credential material.
    relationshipDirection: node.pairing_origin === 'inbound_invite' ? 'inbound' : node.pairing_origin === 'invite' ? 'outbound' : null,
    relationshipState: node.pairing_origin === 'inbound_invite'
      ? (node.relationship_revoked_at !== null ? 'revoked' : node.credential_confirmed_at !== null ? 'established' : 'awaiting_first_use')
      : null,
    credentialState: credentialStateOf(node),
    capabilities,
    lastPlaybackIssue,
    // Progress sync settings (safe to expose — not credentials)
    progressSyncEnabled: node.progress_sync_enabled === 1,
    allowProgressPush: node.allow_progress_push === 1,
    allowProgressReceive: node.allow_progress_receive === 1,
    allowProgressUserIdentity: node.allow_progress_user_identity === 1,
  }
}

// ─── Direct playback diagnostic ───────────────────────────────────────────────

export interface DirectPlaybackDiagnostic {
  directPlaybackAvailable: boolean
  supportsRemotePlayback: boolean
  baseUrlConfigured: boolean
  publicBaseUrl: string | null
  warning?: string
}

function buildDirectPlaybackDiagnostic(
  capabilities: NodeCapabilities | null,
  remoteBaseUrl: string
): DirectPlaybackDiagnostic {
  if (!capabilities) {
    return {
      directPlaybackAvailable: false,
      supportsRemotePlayback: false,
      baseUrlConfigured: false,
      publicBaseUrl: null,
      warning: 'Remote node capabilities are unknown. Run Test or Sync to fetch them.',
    }
  }

  const supportsRemotePlayback = capabilities.supportsRemotePlayback === true
  const baseUrlConfigured = capabilities.baseUrlConfigured === true
  const publicBaseUrl = capabilities.publicBaseUrl ?? null

  if (!supportsRemotePlayback) {
    return {
      directPlaybackAvailable: false,
      supportsRemotePlayback: false,
      baseUrlConfigured,
      publicBaseUrl,
      warning: 'Remote node does not support direct playback.',
    }
  }

  // Check if public base URL points to a loopback address
  const effectiveStreamHost = publicBaseUrl ?? remoteBaseUrl
  if (!baseUrlConfigured || isLoopbackUrl(effectiveStreamHost)) {
    const loopbackAddr = publicBaseUrl ?? remoteBaseUrl
    return {
      directPlaybackAvailable: true,
      supportsRemotePlayback: true,
      baseUrlConfigured: false,
      publicBaseUrl,
      warning:
        `Remote node BASE_URL is not configured or is a loopback address.` +
        ` Direct playback may fail unless your browser is on the same machine as the remote node (${loopbackAddr}).`,
    }
  }

  return {
    directPlaybackAvailable: true,
    supportsRemotePlayback: true,
    baseUrlConfigured: true,
    publicBaseUrl,
  }
}

export async function nodeRoutes(
  app: FastifyInstance,
  opts: { db: DrizzleDB; localNodeId: string; dataDir: string }
) {
  const { db, localNodeId, dataDir } = opts
  const requireAdmin = makeRequireAdmin(db)
  const requireAuth = makeRequireAuth(db)

  // GET / — list all nodes
  // ── Legacy (Home-wide token) retirement workflow ──────────────────────────────────────────────────────────────
  // The Home-wide federation token is one shared credential: it can reach every library this Home serves and cannot be
  // limited or revoked per peer. Retiring it is an explicit, confirmed, audited step that is VERIFIED afterwards by
  // proving the old token no longer authenticates. A generated report alone never marks the migration complete.
  type LegacyPeer = { nodeId: string; name: string; status: string; replacementVerified: boolean; replacementSharesLibraries: boolean; effectiveAccess: string }
  async function legacyReport() {
    const all = await db.select().from(nodes).where(eq(nodes.kind, 'remote'))
    const key = (n: { name: string }) => n.name.trim().toLowerCase()
    const legacy = all.filter((n) => credentialStateOf(n) === 'legacy')
    const peers: LegacyPeer[] = legacy.map((n) => {
      const repl = all.filter((m) => m.id !== n.id && key(m) === key(n) && m.pairing_origin === 'inbound_invite' && m.relationship_revoked_at === null)
      const verified = repl.some((m) => m.credential_confirmed_at !== null)
      const sharing = repl.some((m) => listGrants(db, m.id).length > 0)
      const status = repl.length === 0 ? 'needs_repairing' : !verified ? 'replacement_awaiting_first_use' : !sharing ? 'replacement_verified_no_shares' : 'replacement_verified'
      return {
        nodeId: n.id, name: n.name, status, replacementVerified: verified, replacementSharesLibraries: sharing,
        // What the old credential can do, in words. The replacement shows only what you have explicitly shared.
        effectiveAccess: 'Home-wide token: every library on this Home is reachable by whoever holds it; it cannot be narrowed or revoked for this peer alone.',
      }
    })
    const [local] = await db.select({ h: nodes.federation_token_hash }).from(nodes).where(eq(nodes.id, localNodeId)).limit(1)
    const tokenActive = !!local?.h
    const [latest] = await db.select().from(legacyRetirements).orderBy(desc(legacyRetirements.retired_at)).limit(1)
    const retired = latest ?? null
    const verifiedEv = latest?.verified_at ?? null
    const migrated = peers.filter((p) => p.status === 'replacement_verified').length
    const state: 'not_needed' | 'in_progress' | 'ready_to_retire' | 'retired_unverified' | 'complete' =
      !tokenActive && retired ? (verifiedEv ? 'complete' : 'retired_unverified')
      : !tokenActive ? 'not_needed'
      : peers.length > 0 && migrated === peers.length ? 'ready_to_retire' : 'in_progress'
    return { peers, migrated, tokenActive, state, retiredAt: retired ? new Date(retired.retired_at).toISOString() : null, verifiedAt: verifiedEv ? new Date(verifiedEv).toISOString() : null }
  }

  // GET /legacy-migration — operator view of Home-wide (legacy) credentials and their scoped replacements.
  // Read-only: it never changes or retires anything. No tokens, hashes or addresses are returned.
  app.get('/legacy-migration', { preHandler: requireAdmin }, async () => {
    const r = await legacyReport()
    return ok({
      legacyCount: r.peers.length,
      migratedCount: r.migrated,
      state: r.state, tokenActive: r.tokenActive, retiredAt: r.retiredAt, verifiedAt: r.verifiedAt,
      warning: r.peers.length === 0 ? null : 'Legacy connections use a Home-wide token: they cannot be limited to specific libraries and cannot be revoked individually. Re-pair each one with an invitation.',
      peers: r.peers,
      guidance: [
        'Create a Trusted Home invitation for the peer and have its admin accept it.',
        'Share only the libraries the peer should see, with play permission only where intended.',
        'Ask the peer to confirm playback through the new relationship (status becomes replacement_verified).',
        'When every legacy peer shows replacement_verified, retire the Home-wide token (POST /nodes/legacy-migration/retire). This disconnects all remaining legacy peers at once and cannot be undone except by re-pairing.',
        'After retiring, prove it: POST /nodes/legacy-migration/verify-retired with the old token. The migration is complete only when that check passes.',
      ],
      canRetireNow: r.tokenActive && r.peers.length > 0 && r.migrated === r.peers.length,
    })
  })

  // POST /legacy-migration/retire — explicit retirement of the Home-wide token. Never silent: it needs `confirm: true`, and any
  // legacy peer that has no verified replacement must be listed in `acknowledgeUnmigrated` (so no install is cut off by surprise).
  app.post<{ Body: { confirm?: unknown; acknowledgeUnmigrated?: unknown } }>('/legacy-migration/retire', { preHandler: requireAdmin }, async (req, reply) => {
    if (req.body?.confirm !== true) { reply.status(400); return { ...err('Retiring the Home-wide token needs explicit confirmation.'), code: 'confirmation_required' } }
    const r = await legacyReport()
    if (!r.tokenActive) { reply.status(409); return { ...err('There is no Home-wide token to retire.'), code: 'nothing_to_retire' } }
    const unmigrated = r.peers.filter((p) => p.status !== 'replacement_verified')
    const ack = Array.isArray(req.body?.acknowledgeUnmigrated) ? (req.body!.acknowledgeUnmigrated as unknown[]).filter((x): x is string => typeof x === 'string') : []
    const missing = unmigrated.filter((p) => !ack.includes(p.nodeId))
    if (missing.length > 0) {
      reply.status(409)
      return { ...err('Some connections have no verified replacement yet. Retiring now would disconnect them. Acknowledge each one to continue.'), code: 'unmigrated_peers', unmigrated: missing.map((p) => ({ nodeId: p.nodeId, name: p.name, status: p.status })) }
    }
    await db.update(nodes).set({ federation_token_hash: null, updated_at: new Date().toISOString() }).where(eq(nodes.id, localNodeId))
    await db.insert(legacyRetirements).values({ id: crypto.randomUUID(), retired_at: Date.now(), verified_at: null, legacy_peers: r.peers.length, migrated_peers: r.migrated, disconnected_peers: unmigrated.length })
    return ok({ retired: true, disconnectedPeers: unmigrated.length, state: 'retired_unverified', next: 'POST /api/v1/nodes/legacy-migration/verify-retired with the old token' })
  })

  // POST /legacy-migration/verify-retired — proves the old token no longer authenticates. The token is only compared, never stored or logged.
  app.post<{ Body: { token?: unknown } }>('/legacy-migration/verify-retired', { preHandler: requireAdmin }, async (req, reply) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : ''
    if (token.length < 16 || token.length > 512) { reply.status(400); return { ...err('Provide the old Home-wide token to check.'), code: 'token_required' } }
    const r = await legacyReport()
    if (r.tokenActive || !r.retiredAt) { reply.status(409); return { ...err('The Home-wide token has not been retired yet.'), code: 'not_retired' } }
    const stillWorks = authenticateFederationCredential(db, localNodeId, token) !== null
    if (!stillWorks) {
      const [latest] = await db.select().from(legacyRetirements).orderBy(desc(legacyRetirements.retired_at)).limit(1)
      if (latest) await db.update(legacyRetirements).set({ verified_at: Date.now() }).where(eq(legacyRetirements.id, latest.id))
    }
    if (stillWorks) { reply.status(409); return { ...err('That token still authenticates. The Home-wide credential has not been retired.'), code: 'still_authenticates', verified: false } }
    return ok({ verified: true, state: 'complete' })
  })

  app.get('/', { preHandler: requireAdmin }, async () => {
    const rows = await db.select().from(nodes)
    return ok(rows.map(sanitizeNode))
  })

  // POST / — add remote node
  app.post<{ Body: { name?: string; base_url?: string; api_token?: string } }>(
    '/',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { name, base_url, api_token } = req.body ?? {}
      if (!name || !base_url || !api_token) {
        reply.status(400)
        return err('name, base_url, and api_token are required')
      }
      try {
        new URL(base_url)
      } catch {
        reply.status(400)
        return err('base_url must be a valid URL')
      }
      const id = crypto.randomUUID()
      const now = new Date().toISOString()
      const api_token_encrypted = encryptApiKey(api_token, dataDir)
      await db.insert(nodes).values({
        id,
        name,
        kind: 'remote',
        base_url,
        status: 'unknown',
        api_token_encrypted,
        created_at: now,
        updated_at: now,
      })
      const [created] = await db.select().from(nodes).where(eq(nodes.id, id))
      reply.status(201)
      return ok(sanitizeNode(created))
    }
  )

  // GET /:id — node detail
  app.get<{ Params: { id: string } }>('/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const [node] = await db.select().from(nodes).where(eq(nodes.id, req.params.id))
    if (!node) {
      reply.status(404)
      return err('Node not found')
    }
    return ok(sanitizeNode(node))
  })

  // PATCH /:id/settings — update progress sync settings for a node (admin only)
  app.patch<{
    Params: { id: string }
    Body: Partial<{
      progressSyncEnabled: boolean
      allowProgressPush: boolean
      allowProgressReceive: boolean
      allowProgressUserIdentity: boolean
    }>
  }>('/:id/settings', { preHandler: requireAdmin }, async (req, reply) => {
    const [node] = await db.select().from(nodes).where(eq(nodes.id, req.params.id))
    if (!node) {
      reply.status(404)
      return err('Node not found')
    }
    const now = new Date().toISOString()
    const updates: Partial<typeof nodes.$inferInsert> = { updated_at: now }

    if (typeof req.body?.progressSyncEnabled === 'boolean') {
      updates.progress_sync_enabled = req.body.progressSyncEnabled ? 1 : 0
    }
    if (typeof req.body?.allowProgressPush === 'boolean') {
      updates.allow_progress_push = req.body.allowProgressPush ? 1 : 0
    }
    if (typeof req.body?.allowProgressReceive === 'boolean') {
      updates.allow_progress_receive = req.body.allowProgressReceive ? 1 : 0
    }
    if (typeof req.body?.allowProgressUserIdentity === 'boolean') {
      updates.allow_progress_user_identity = req.body.allowProgressUserIdentity ? 1 : 0
    }

    await db.update(nodes).set(updates).where(eq(nodes.id, req.params.id))
    const [updated] = await db.select().from(nodes).where(eq(nodes.id, req.params.id))

    recordAuditEvent(db, {
      action: 'trusted_home_settings_changed',
      result: 'success',
      reasonCode: 'settings_updated',
      nodeId: req.params.id,
      context: {
        progressSyncEnabled: updated.progress_sync_enabled === 1,
        allowProgressPush: updated.allow_progress_push === 1,
        allowProgressReceive: updated.allow_progress_receive === 1,
        allowProgressUserIdentity: updated.allow_progress_user_identity === 1,
      },
    })

    // Return only settings summary — NEVER credentials, tokens, or paths
    return ok({
      id: updated.id,
      name: updated.name,
      kind: updated.kind,
      progressSyncEnabled: updated.progress_sync_enabled === 1,
      allowProgressPush: updated.allow_progress_push === 1,
      allowProgressReceive: updated.allow_progress_receive === 1,
      allowProgressUserIdentity: updated.allow_progress_user_identity === 1,
    })
  })

  // PATCH /:id — update remote node
  app.patch<{
    Params: { id: string }
    Body: Partial<{ name: string; base_url: string; api_token: string }>
  }>('/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const [node] = await db.select().from(nodes).where(eq(nodes.id, req.params.id))
    if (!node) {
      reply.status(404)
      return err('Node not found')
    }
    if (node.kind === 'local') {
      reply.status(400)
      return err('Cannot modify the local node via this endpoint')
    }
    const now = new Date().toISOString()
    const updates: Partial<typeof nodes.$inferInsert> = { updated_at: now }
    if (req.body?.name) updates.name = req.body.name
    if (req.body?.base_url) {
      try {
        new URL(req.body.base_url)
      } catch {
        reply.status(400)
        return err('base_url must be a valid URL')
      }
      updates.base_url = req.body.base_url
    }
    if (req.body?.api_token) {
      updates.api_token_encrypted = encryptApiKey(req.body.api_token, dataDir)
    }
    await db.update(nodes).set(updates).where(eq(nodes.id, req.params.id))
    const [updated] = await db.select().from(nodes).where(eq(nodes.id, req.params.id))
    return ok(sanitizeNode(updated))
  })

  // DELETE /:id — disconnect a Trusted Home node with explicit catalog cleanup
  //
  // Removes in order (inside a transaction):
  //   1. library_permissions rows for all libraries belonging to this node
  //   2. media_files rows scoped to this node and its libraries
  //   3. media_items rows in those libraries
  //   4. libraries rows belonging to this node
  //   5. the node row itself
  //
  // NEVER touches local library or media rows. All deletions are scoped to the
  // target node's library IDs. Foreign-key cascades would handle most of this
  // when foreign_keys=ON, but we do it explicitly to: (a) return a cleanup
  // summary, and (b) make the safety invariant auditable in code.
  app.delete<{ Params: { id: string } }>(
    '/:id',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { id: targetId } = req.params
      const [node] = await db.select().from(nodes).where(eq(nodes.id, targetId))
      if (!node) {
        reply.status(404)
        return err('Node not found')
      }
      if (node.kind === 'local') {
        reply.status(400)
        return err('Cannot disconnect the local home')
      }

      // Collect library IDs belonging only to this node (pre-transaction read is safe)
      const nodeLibraries = await db
        .select({ id: libraries.id })
        .from(libraries)
        .where(eq(libraries.node_id, targetId))
      const libraryIds = nodeLibraries.map((l) => l.id)

      // Run all cleanup inside a single transaction — atomic or nothing.
      // db.transaction() is synchronous for better-sqlite3 and returns the
      // callback's return value directly.
      const result = db.transaction((tx) => {
        let librariesRemoved = 0
        let mediaItemsRemoved = 0
        let mediaFilesRemoved = 0
        let grantsRemoved = 0

        if (libraryIds.length > 0) {
          // 1. Remove all library_permissions for this node's libraries
          const grantRows = tx
            .delete(libraryPermissions)
            .where(inArray(libraryPermissions.library_id, libraryIds))
            .returning({ id: libraryPermissions.id })
            .all()
          grantsRemoved = grantRows.length

          // 2. Delete media_files scoped to this node and its libraries
          const fileRows = tx
            .delete(mediaFiles)
            .where(
              and(
                eq(mediaFiles.node_id, targetId),
                inArray(mediaFiles.library_id, libraryIds)
              )
            )
            .returning({ id: mediaFiles.id })
            .all()
          mediaFilesRemoved = fileRows.length

          // 3. Delete media_items in this node's libraries
          const itemRows = tx
            .delete(mediaItems)
            .where(inArray(mediaItems.library_id, libraryIds))
            .returning({ id: mediaItems.id })
            .all()
          mediaItemsRemoved = itemRows.length

          // 4. Delete the libraries themselves
          const libRows = tx
            .delete(libraries)
            .where(eq(libraries.node_id, targetId))
            .returning({ id: libraries.id })
            .all()
          librariesRemoved = libRows.length
        }

        // 5. Delete the node itself (for an inbound relationship this also invalidates its credential)
        tx.delete(nodes).where(eq(nodes.id, targetId)).run()

        return { librariesRemoved, mediaItemsRemoved, mediaFilesRemoved, grantsRemoved }
      })

      if (node.pairing_origin === 'inbound_invite' || node.pairing_origin === 'invite') {
        recordAuditEvent(db, { action: 'relationship_revoked', result: 'success', reasonCode: 'relationship_revoked_by_admin', nodeId: targetId })
      }
      // We held a relationship credential for this Home: tell it to end the relationship so the
      // credential is not left valid there. Stored base_url only (SSRF), no body. A failure is NOT
      // reported as success: the revocation is queued for bounded retry and reported as pending.
      let remoteRevocation: 'confirmed' | 'pending' | 'not_applicable' = 'not_applicable'
      if (node.pairing_origin === 'invite' && node.base_url && node.api_token_encrypted) {
        remoteRevocation = await revokeAtSource(db, dataDir, { homeName: node.name, baseUrl: node.base_url, credentialEncrypted: node.api_token_encrypted })
      }

      return ok({
        nodeRemoved: true,
        remoteRevocation,
        ...result,
      })
    }
  )

  // POST /:id/revoke-relationship — end an invitation-established relationship where this Home is
  // the source. The peer's credential stops authenticating immediately; its row (name, history)
  // remains so the state is visible. Invitations are unaffected. Idempotent.
  app.post<{ Params: { id: string } }>(
    '/:id/revoke-relationship',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const done = revokeRelationship(db, req.params.id, 'admin')
      if (!done) {
        reply.status(404)
        return err('No invitation-based relationship found for this Home')
      }
      return ok({ revoked: true })
    }
  )

  // ── Credential lifecycle (Wave III) ────────────────────────────────────────────

  // POST /:id/rotate-credential — replace the relationship credential held for a source Home.
  // Recovery-safe: re-running resumes an interrupted rotation. Response carries state only.
  app.post<{ Params: { id: string } }>(
    '/:id/rotate-credential',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const result = await rotateCredential(db, dataDir, req.params.id)
      if (result.state === 'failed' && result.reason === 'not_rotatable') {
        reply.status(409)
        return err('Only a connection made with an invitation can rotate its credential.')
      }
      return ok(result)
    }
  )

  // GET /pending-revocations — disconnects whose source Home could not be told yet
  app.get('/pending-revocations', { preHandler: requireAdmin }, async () => {
    const rows = await db.select({
      id: pendingRemoteRevocations.id,
      homeName: pendingRemoteRevocations.home_name,
      state: pendingRemoteRevocations.state,
      attempts: pendingRemoteRevocations.attempts,
      nextAttemptAt: pendingRemoteRevocations.next_attempt_at,
      lastErrorCode: pendingRemoteRevocations.last_error_code,
      createdAt: pendingRemoteRevocations.created_at,
    }).from(pendingRemoteRevocations).orderBy(desc(pendingRemoteRevocations.created_at)).limit(50)
    return ok(rows)
  })

  // POST /pending-revocations/:id/retry — try now
  app.post<{ Params: { id: string } }>(
    '/pending-revocations/:id/retry',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const state = await retryRevocation(db, dataDir, req.params.id)
      if (state === 'missing') {
        reply.status(404)
        return err('Not found')
      }
      return ok({ state })
    }
  )

  // ── Source-side sharing (Wave III) ─────────────────────────────────────────────
  // Which of THIS Home's libraries an invitation-established Trusted Home may use. Establishing
  // trust grants nothing; every library is an explicit decision. Admin only.

  // GET /:id/sharing — effective permissions, libraries and recent sharing activity
  app.get<{ Params: { id: string } }>(
    '/:id/sharing',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const [peer] = await db.select().from(nodes).where(eq(nodes.id, req.params.id)).limit(1)
      if (!peer || peer.kind !== 'remote') {
        reply.status(404)
        return err('Trusted Home not found')
      }
      const scoped = peer.pairing_origin === 'inbound_invite'
      const locals = await db.select().from(libraries).where(eq(libraries.node_id, localNodeId))
      const grants = new Map(listGrants(db, peer.id).map((g) => [g.libraryId, g]))
      const counts = new Map<string, number>()
      for (const l of locals) {
        const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(mediaItems).where(eq(mediaItems.library_id, l.id))
        counts.set(l.id, Number(n))
      }
      const recent = scoped
        ? await db.select({
            at: trustedHomeAuditEvents.occurred_at,
            action: trustedHomeAuditEvents.action,
            result: trustedHomeAuditEvents.result,
            context: trustedHomeAuditEvents.context_json,
          }).from(trustedHomeAuditEvents)
            .where(and(
              eq(trustedHomeAuditEvents.node_id, peer.id),
              inArray(trustedHomeAuditEvents.action, ['sharing_grant_added', 'sharing_grant_changed', 'sharing_grant_removed', 'sharing_access_denied']),
            ))
            .orderBy(desc(trustedHomeAuditEvents.occurred_at))
            .limit(20)
        : []
      const nameOf = new Map(locals.map((l) => [l.id, l.name]))
      return ok({
        nodeId: peer.id,
        // 'scoped'  – per-library policy applies (invitation relationship)
        // 'legacy'  – manual Home-wide-token pairing: the source cannot scope it (see migration path)
        // 'viewer'  – this Home connected to that Home; their policy decides what we see
        mode: scoped ? 'scoped' : peer.pairing_origin === 'invite' ? 'viewer' : 'legacy',
        relationshipRevoked: peer.relationship_revoked_at !== null,
        libraries: scoped
          ? locals.map((l) => {
              const g = grants.get(l.id)
              return { id: l.id, name: l.name, kind: l.kind, itemCount: counts.get(l.id) ?? 0, shared: !!g, canView: g?.canView ?? false, canPlay: g?.canPlay ?? false }
            })
          : [],
        effective: scoped
          ? { discover: 'granted libraries only', metadata: 'granted libraries only', play: 'libraries marked "can play" only', progress: 'libraries marked "can play" only, and only if progress sync is enabled on both Homes' }
          : null,
        recentActivity: recent.map((r) => {
          let libraryId: string | null = null
          try { libraryId = (JSON.parse(r.context ?? '{}') as { libraryId?: string }).libraryId ?? null } catch { /* ignore */ }
          return { at: r.at, action: r.action, result: r.result, libraryName: libraryId ? (nameOf.get(libraryId) ?? 'a removed library') : null }
        }),
      })
    }
  )

  // PUT /:id/sharing/libraries/:libraryId — grant (or change) access to one library
  app.put<{ Params: { id: string; libraryId: string }; Body: { canPlay?: unknown } }>(
    '/:id/sharing/libraries/:libraryId',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const canPlay = req.body?.canPlay === true
      const res = setGrant(db, localNodeId, req.params.id, req.params.libraryId, { canView: true, canPlay })
      if (!res.ok) {
        reply.status(res.error === 'not_scoped' ? 409 : res.error === 'peer_revoked' ? 409 : 404)
        return err(
          res.error === 'not_scoped' ? 'This connection uses a Home-wide token; sharing cannot be scoped. Reconnect it with an invitation.'
          : res.error === 'peer_revoked' ? 'This relationship was revoked.'
          : 'Not found',
        )
      }
      return ok(res.grant)
    }
  )

  // DELETE /:id/sharing/libraries/:libraryId — withdraw access to one library (effective immediately)
  app.delete<{ Params: { id: string; libraryId: string } }>(
    '/:id/sharing/libraries/:libraryId',
    { preHandler: requireAdmin },
    async (req) => {
      const removed = removeGrant(db, req.params.id, req.params.libraryId)
      return ok({ removed })
    }
  )

  // DELETE /:id/access — bulk revoke all library_permissions for a node's libraries
  //
  // Does NOT remove libraries or media items — only removes the grant rows so
  // users lose access. The connection and catalog remain intact.
  app.delete<{ Params: { id: string } }>(
    '/:id/access',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { id: nodeId } = req.params
      const [node] = await db.select().from(nodes).where(eq(nodes.id, nodeId))
      if (!node) {
        reply.status(404)
        return err('Node not found')
      }

      if (node.kind === 'local') {
        reply.status(400)
        return err('Cannot bulk-revoke access on the local home')
      }

      // Find all libraries belonging to this node
      const nodeLibraries = await db
        .select({ id: libraries.id })
        .from(libraries)
        .where(eq(libraries.node_id, nodeId))
      const libraryIds = nodeLibraries.map((l) => l.id)

      if (libraryIds.length === 0) {
        return ok({ grantsRemoved: 0 })
      }

      // Delete all library_permissions rows for those libraries
      const deleted = await db
        .delete(libraryPermissions)
        .where(inArray(libraryPermissions.library_id, libraryIds))
        .returning({ id: libraryPermissions.id })

      return ok({ grantsRemoved: deleted.length })
    }
  )

  // POST /:id/test — test connection to remote node
  app.post<{ Params: { id: string } }>(
    '/:id/test',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const [node] = await db.select().from(nodes).where(eq(nodes.id, req.params.id))
      if (!node) {
        reply.status(404)
        return err('Node not found')
      }
      if (node.kind === 'local') {
        reply.status(400)
        return err('Cannot test the local node')
      }
      if (!node.base_url || !node.api_token_encrypted) {
        reply.status(400)
        return err('Node is missing base_url or api_token')
      }
      const rawToken = decryptApiKey(node.api_token_encrypted, dataDir)
      const now = Date.now()
      const result = await checkRemoteHealth(node.base_url, rawToken)
      if (result.online) {
        const capabilities = await fetchRemoteCapabilities(node.base_url, rawToken)
        await db
          .update(nodes)
          .set({
            status: 'online',
            last_seen_at: now,
            last_error: null,
            capabilities_json: capabilities ? JSON.stringify(capabilities) : null,
            updated_at: new Date().toISOString(),
          })
          .where(eq(nodes.id, node.id))
        return ok({ online: true, capabilities: capabilities ?? null })
      } else {
        await db
          .update(nodes)
          .set({
            status: 'error',
            last_error: result.error ?? 'Connection failed',
            updated_at: new Date().toISOString(),
          })
          .where(eq(nodes.id, node.id))
        return ok({ online: false, error: result.error })
      }
    }
  )

  // POST /:id/sync — sync remote catalog
  // Query params:
  //   ?force=true  — ignore last_sync_at and do a full sync regardless
  //
  // Default behaviour:
  //   - If node.last_sync_at is null → full sync
  //   - If node.last_sync_at is set  → incremental sync (?since=<last_sync_at>)
  //     - Remote returns 400 for ?since → fall back to full sync, sets fallbackUsed=true
  //     - Any other remote error → 500, does NOT update last_sync_at
  //
  // last_sync_at is updated ONLY on success.
  app.post<{ Params: { id: string }; Querystring: { force?: string } }>(
    '/:id/sync',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const [node] = await db.select().from(nodes).where(eq(nodes.id, req.params.id))
      if (!node) {
        reply.status(404)
        return err('Node not found')
      }
      if (node.kind === 'local') {
        reply.status(400)
        return err('Cannot sync the local node')
      }
      if (!node.base_url || !node.api_token_encrypted) {
        reply.status(400)
        return err('Node is missing base_url or api_token')
      }
      const force = req.query.force === 'true' || req.query.force === '1'

      // Reject if a background or concurrent sync is already in progress for this node
      if (syncInProgress.has(node.id)) {
        reply.status(409)
        return err('Sync already in progress for this node')
      }

      syncInProgress.add(node.id)
      try {
        // Record that an attempt is starting
        await db
          .update(nodes)
          .set({ last_sync_attempt_at: new Date().toISOString() })
          .where(eq(nodes.id, node.id))

        const nowMs = Date.now()
        const rawTokenForSync = decryptApiKey(node.api_token_encrypted, dataDir)
        const [syncResult, capabilities] = await Promise.all([
          syncRemoteNode(node.id, node.base_url, node.api_token_encrypted, dataDir, db, {
            lastSyncAt: node.last_sync_at,
            force,
            tombstoneRetentionDays: config.tombstoneRetentionDays,
          }),
          fetchRemoteCapabilities(node.base_url, rawTokenForSync),
        ])
        // Success: update sync counts and clear current error state.
        // last_sync_error_at is intentionally preserved — it records when the last error occurred,
        // not whether an error is currently active. Active error state = last_sync_error_code IS NOT NULL.
        await db
          .update(nodes)
          .set({
            status: 'online',
            last_seen_at: nowMs,
            last_sync_at: nowMs,
            last_error: null,
            capabilities_json: capabilities ? JSON.stringify(capabilities) : null,
            last_sync_mode: syncResult.fullSync ? 'full' : 'incremental',
            last_sync_fallback_reason: syncResult.fallbackReason ?? null,
            last_sync_items_synced: syncResult.itemsSynced,
            last_sync_versions_synced: syncResult.versionsSynced,
            last_sync_files_synced: syncResult.filesSynced,
            last_sync_tombstones_applied: syncResult.tombstonesApplied,
            last_sync_libraries_removed: syncResult.librariesRemoved,
            last_sync_items_removed: syncResult.itemsRemoved,
            last_sync_versions_removed: syncResult.versionsRemoved,
            last_sync_files_removed: syncResult.filesRemoved,
            last_sync_diagnostics_updated_at: new Date().toISOString(),
            last_sync_error_code: null,
            last_sync_error_message: null,
            updated_at: new Date().toISOString(),
          })
          .where(eq(nodes.id, node.id))
        return ok({ ...syncResult, synced: true, capabilities: capabilities ?? null })
      } catch (e) {
        const errMsg = e instanceof Error ? e.message : 'Sync failed'
        const classified = classifySyncError(e)
        // Failure: record safe error details but do NOT overwrite last successful sync count fields
        await db
          .update(nodes)
          .set({
            status: 'error',
            last_error: errMsg,
            last_sync_error_at: new Date().toISOString(),
            last_sync_error_code: classified.code,
            last_sync_error_message: classified.safeMessage,
            updated_at: new Date().toISOString(),
          })
          .where(eq(nodes.id, node.id))
        reply.status(500)
        return err(classified.safeMessage)
      } finally {
        syncInProgress.delete(node.id)
      }
    }
  )

  // GET /:id/check — fetch and evaluate direct-playback readiness for a remote node
  app.get<{ Params: { id: string } }>(
    '/:id/check',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const [node] = await db.select().from(nodes).where(eq(nodes.id, req.params.id))
      if (!node) {
        reply.status(404)
        return err('Node not found')
      }
      if (node.kind === 'local') {
        reply.status(400)
        return err('Cannot check the local node')
      }
      if (!node.base_url || !node.api_token_encrypted) {
        reply.status(400)
        return err('Node is missing base_url or api_token')
      }

      // Use cached capabilities if available (from last test/sync); optionally
      // refresh by passing ?refresh=1. This avoids a slow network call on every load.
      let capabilities: NodeCapabilities | null = node.capabilities_json
        ? (() => { try { return JSON.parse(node.capabilities_json) as NodeCapabilities } catch { return null } })()
        : null

      if (!capabilities) {
        // No cached capabilities — try to fetch them now
        const rawToken = decryptApiKey(node.api_token_encrypted, dataDir)
        capabilities = await fetchRemoteCapabilities(node.base_url, rawToken)
        if (capabilities) {
          await db
            .update(nodes)
            .set({ capabilities_json: JSON.stringify(capabilities), updated_at: new Date().toISOString() })
            .where(eq(nodes.id, node.id))
        }
      }

      const diagnostic = buildDirectPlaybackDiagnostic(capabilities, node.base_url)

      // Build remotePlayback summary for admin visibility
      const proxyEnabled = config.trustedHomePlaybackProxyEnabled
      const hasCredentials = !!(node.api_token_encrypted)
      const nodeAddress = node.base_url

      let recommendedMode: 'proxy' | 'direct' | 'unavailable'
      const warnings: string[] = []

      if (proxyEnabled && hasCredentials) {
        recommendedMode = 'proxy'
      } else if (diagnostic.directPlaybackAvailable) {
        recommendedMode = 'direct'
        if (!diagnostic.baseUrlConfigured || isLoopbackUrl(nodeAddress)) {
          warnings.push('Source Home address may not be reachable from browser')
        }
      } else {
        recommendedMode = 'unavailable'
      }

      if (!proxyEnabled) {
        warnings.push('Proxy playback is disabled (TRUSTED_HOME_PLAYBACK_PROXY_ENABLED=false)')
      }

      const remotePlayback = {
        proxyAvailable: proxyEnabled && hasCredentials,
        directPlaybackAvailable: diagnostic.directPlaybackAvailable,
        recommendedMode,
        warnings,
      }

      return ok({ ...diagnostic, remotePlayback })
    }
  )

  // GET /:nodeId/media/:mediaId/artwork/:kind — proxy remote artwork to authenticated user
  app.get<{ Params: { nodeId: string; mediaId: string; kind: string } }>(
    '/:nodeId/media/:mediaId/artwork/:kind',
    { preHandler: requireAuth },
    async (req, reply) => {
      const { nodeId, mediaId, kind } = req.params

      if (kind !== 'poster' && kind !== 'backdrop') {
        reply.status(400)
        return err('kind must be "poster" or "backdrop"')
      }

      const user = req.user!

      // Verify user has permission to view the media item
      const [item] = await db
        .select({ library_id: mediaItems.library_id })
        .from(mediaItems)
        .where(eq(mediaItems.id, mediaId))

      if (!item) {
        reply.status(404)
        return err('Media item not found')
      }

      if (!await canViewLibrary(user, item.library_id, db)) {
        reply.status(404)
        return err('Media item not found')
      }

      // Look up remote node and decrypt token
      const [node] = await db.select().from(nodes).where(eq(nodes.id, nodeId))
      if (!node || node.kind !== 'remote' || !node.base_url || !node.api_token_encrypted) {
        reply.status(404)
        return err('Remote node not found')
      }

      const rawToken = decryptApiKey(node.api_token_encrypted, dataDir)

      let remoteRes: Response
      try {
        remoteRes = await fetch(
          `${node.base_url}/api/v1/federation/media/${mediaId}/artwork/${kind}`,
          {
            headers: { Authorization: `Bearer ${rawToken}` },
            signal: AbortSignal.timeout(15000),
          }
        )
      } catch {
        reply.status(502)
        return err('Remote node unreachable')
      }

      if (remoteRes.status === 404) {
        reply.status(404)
        return err('Artwork not available on remote node')
      }

      if (!remoteRes.ok) {
        reply.status(502)
        return err('Remote node returned an error')
      }

      const contentType = remoteRes.headers.get('content-type') ?? 'application/octet-stream'
      const buffer = Buffer.from(await remoteRes.arrayBuffer())

      reply.header('Content-Type', contentType)
      reply.header('Content-Length', String(buffer.length))
      reply.header('Cache-Control', 'public, max-age=86400')
      return reply.send(buffer)
    }
  )

  // ─── Trusted Home access management ──────────────────────────────────────────

  /**
   * GET /:id/access-summary — per-library grant summary for a remote node (admin only).
   *
   * Returns:
   *   { node: { id, name, address }, libraries: [ { id, name, kind, grants, ungrantedUsers } ] }
   *
   * - Only returns libraries belonging to this node.
   * - Never exposes password_hash, token_hash, or credential fields.
   * - ungrantedUsers = non-admin users with no grant row for that library.
   */
  app.get<{ Params: { id: string } }>(
    '/:id/access-summary',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { id: nodeId } = req.params

      const [node] = await db.select().from(nodes).where(eq(nodes.id, nodeId))
      if (!node) {
        reply.status(404)
        return err('Node not found')
      }

      // Get libraries for this node
      const nodeLibraries = await db
        .select()
        .from(libraries)
        .where(eq(libraries.node_id, nodeId))

      // Get all non-admin users
      const allUsers = await db
        .select({
          id: users.id,
          display_name: users.display_name,
          username: users.username,
          role: users.role,
        })
        .from(users)
        .where(eq(users.disabled, 0))

      const nonAdminUsers = allUsers.filter((u) => u.role !== 'admin')

      // Build library summaries
      const librarySummaries = await Promise.all(
        nodeLibraries.map(async (lib) => {
          const perms = await db
            .select({
              user_id: libraryPermissions.user_id,
              can_view: libraryPermissions.can_view,
              can_play: libraryPermissions.can_play,
              display_name: users.display_name,
              username: users.username,
            })
            .from(libraryPermissions)
            .innerJoin(users, eq(libraryPermissions.user_id, users.id))
            .where(eq(libraryPermissions.library_id, lib.id))

          const grantedUserIds = new Set(perms.map((p) => p.user_id))

          const grants = perms.map((p) => ({
            userId: p.user_id,
            userName: p.display_name ?? p.username ?? p.user_id,
            canView: p.can_view,
            canPlay: p.can_play,
          }))

          const ungrantedUsers = nonAdminUsers
            .filter((u) => !grantedUserIds.has(u.id))
            .map((u) => ({
              userId: u.id,
              userName: u.display_name ?? u.username ?? u.id,
            }))

          return {
            id: lib.id,
            name: lib.name,
            kind: lib.kind,
            grants,
            ungrantedUsers,
          }
        })
      )

      return ok({
        node: {
          id: node.id,
          name: node.name,
          address: node.base_url ?? null,
        },
        libraries: librarySummaries,
      })
    }
  )

  /**
   * PUT /:id/access — bulk upsert library permissions for a remote node (admin only).
   *
   * Body: { grants: [ { libraryId, userId, canView, canPlay } ] }
   *
   * - Validates each libraryId belongs to this node (403 if not).
   * - Upserts into library_permissions.
   * - canView: false + canPlay: false effectively revokes.
   * - Idempotent.
   * - Returns updated access summary for affected libraries.
   */
  app.put<{
    Params: { id: string }
    Body: { grants: Array<{ libraryId: string; userId: string; canView: boolean; canPlay: boolean }> }
  }>(
    '/:id/access',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { id: nodeId } = req.params
      const { grants } = req.body ?? {}

      const [node] = await db.select().from(nodes).where(eq(nodes.id, nodeId))
      if (!node) {
        reply.status(404)
        return err('Node not found')
      }

      if (!Array.isArray(grants) || grants.length === 0) {
        reply.status(400)
        return err('grants array is required and must not be empty')
      }

      // Get libraries for this node
      const nodeLibraries = await db
        .select({ id: libraries.id })
        .from(libraries)
        .where(eq(libraries.node_id, nodeId))
      const nodeLibraryIdSet = new Set(nodeLibraries.map((l) => l.id))

      // Validate all libraryIds belong to this node
      for (const grant of grants) {
        if (!nodeLibraryIdSet.has(grant.libraryId)) {
          reply.status(403)
          return err(`Library ${grant.libraryId} does not belong to node ${nodeId}`)
        }
      }

      const now = new Date().toISOString()
      const affectedLibraryIds = new Set<string>()

      // Upsert each grant
      for (const grant of grants) {
        affectedLibraryIds.add(grant.libraryId)

        // Check for admin users — skip silently (admins always have access)
        const [targetUser] = await db
          .select({ role: users.role })
          .from(users)
          .where(eq(users.id, grant.userId))
          .limit(1)
        if (targetUser?.role === 'admin') continue

        const [existing] = await db
          .select()
          .from(libraryPermissions)
          .where(
            and(
              eq(libraryPermissions.library_id, grant.libraryId),
              eq(libraryPermissions.user_id, grant.userId)
            )
          )
          .limit(1)

        if (existing) {
          await db
            .update(libraryPermissions)
            .set({ can_view: grant.canView, can_play: grant.canPlay, updated_at: now })
            .where(eq(libraryPermissions.id, existing.id))
        } else {
          await db.insert(libraryPermissions).values({
            id: crypto.randomUUID(),
            library_id: grant.libraryId,
            user_id: grant.userId,
            can_view: grant.canView,
            can_play: grant.canPlay,
            created_at: now,
            updated_at: now,
          })
        }
      }

      // Return updated summary for affected libraries
      const affectedIds = Array.from(affectedLibraryIds)
      const updatedLibraries = await db
        .select()
        .from(libraries)
        .where(inArray(libraries.id, affectedIds))

      const allNonAdminUsers = await db
        .select({
          id: users.id,
          display_name: users.display_name,
          username: users.username,
          role: users.role,
        })
        .from(users)
        .where(eq(users.disabled, 0))
      const nonAdminUsers = allNonAdminUsers.filter((u) => u.role !== 'admin')

      const updatedSummaries = await Promise.all(
        updatedLibraries.map(async (lib) => {
          const perms = await db
            .select({
              user_id: libraryPermissions.user_id,
              can_view: libraryPermissions.can_view,
              can_play: libraryPermissions.can_play,
              display_name: users.display_name,
              username: users.username,
            })
            .from(libraryPermissions)
            .innerJoin(users, eq(libraryPermissions.user_id, users.id))
            .where(eq(libraryPermissions.library_id, lib.id))

          const grantedUserIds = new Set(perms.map((p) => p.user_id))

          return {
            id: lib.id,
            name: lib.name,
            kind: lib.kind,
            grants: perms.map((p) => ({
              userId: p.user_id,
              userName: p.display_name ?? p.username ?? p.user_id,
              canView: p.can_view,
              canPlay: p.can_play,
            })),
            ungrantedUsers: nonAdminUsers
              .filter((u) => !grantedUserIds.has(u.id))
              .map((u) => ({ userId: u.id, userName: u.display_name ?? u.username ?? u.id })),
          }
        })
      )

      return ok({ updated: true, libraries: updatedSummaries })
    }
  )

  // ─── Trusted Home playback proxy ──────────────────────────────────────────────

  /**
   * Classify a proxy upstream failure into a safe diagnostic code.
   * Must not include token, URL, path, or upstream response body.
   */
  function classifyPlaybackError(fetchErr: unknown, upstreamStatus?: number): {
    code: 'remote_unreachable' | 'remote_unauthorized' | 'range_failed' | 'proxy_disabled' | 'unknown'
    safeMessage: string
  } {
    if (upstreamStatus === 401 || upstreamStatus === 403) {
      return { code: 'remote_unauthorized', safeMessage: 'Remote Home rejected the playback request (auth error).' }
    }
    if (upstreamStatus === 416) {
      return { code: 'range_failed', safeMessage: 'Remote Home could not satisfy the byte range request.' }
    }
    if (upstreamStatus !== undefined && upstreamStatus >= 500) {
      return { code: 'remote_unreachable', safeMessage: 'Remote Home is temporarily unavailable.' }
    }
    if (fetchErr instanceof Error) {
      const msg = fetchErr.message.toLowerCase()
      if (msg.includes('abort') || msg.includes('timeout')) {
        return { code: 'remote_unreachable', safeMessage: 'Remote Home did not respond in time.' }
      }
      if (msg.includes('econnrefused') || msg.includes('enotfound') || msg.includes('network')) {
        return { code: 'remote_unreachable', safeMessage: 'Could not connect to Remote Home.' }
      }
    }
    return { code: 'unknown', safeMessage: 'Playback from Remote Home failed.' }
  }

  /**
   * Record a playback failure on the node row.
   * MUST NOT store token, Authorization, remote URL, upstream response body, stack trace, or file path.
   */
  async function recordPlaybackIssue(
    nodeId: string,
    mode: string,
    code: string,
    safeMessage: string
  ) {
    try {
      await db
        .update(nodes)
        .set({
          last_playback_issue_at: new Date().toISOString(),
          last_playback_issue_mode: mode,
          last_playback_issue_code: code,
          last_playback_issue_message: safeMessage,
        })
        .where(eq(nodes.id, nodeId))
    } catch {
      // Non-fatal — do not rethrow
    }
  }

  /**
   * Clear the active playback issue on success (preserve _at timestamp).
   */
  async function clearPlaybackIssue(nodeId: string) {
    try {
      await db
        .update(nodes)
        .set({
          last_playback_issue_code: null,
          last_playback_issue_message: null,
        })
        .where(eq(nodes.id, nodeId))
    } catch {
      // Non-fatal — do not rethrow
    }
  }

  /**
   * GET  /nodes/:nodeId/media/:mediaId/stream
   * HEAD /nodes/:nodeId/media/:mediaId/stream
   *
   * Proxies a media stream from a Trusted Home to the authenticated browser.
   * Authentication: user session cookie.
   *
   * Security:
   *   - Requires session auth
   *   - Verifies node is a remote Trusted Home
   *   - Verifies mediaItem belongs to nodeId (no cross-node confusion)
   *   - Checks can_play permission for the remote library (admins bypass)
   *   - Upstream URL constructed ONLY from stored node.base_url (SSRF prevention)
   *   - Only forwards Range header upstream; never forwards auth or other browser headers
   *   - Strips all credential/auth headers from upstream response
   *   - Returns 503 if proxy feature is disabled
   *   - Records playback failure diagnostics on upstream errors (never stores token/URL/path/body)
   *   - Clears active playback issue on success
   */
  async function handleNodeMediaStream(
    req: import('fastify').FastifyRequest<{ Params: { nodeId: string; mediaId: string } }>,
    reply: import('fastify').FastifyReply
  ) {
    if (!config.trustedHomePlaybackProxyEnabled) {
      reply.status(503)
      return err('Trusted Home playback proxy is disabled')
    }

    const { nodeId, mediaId } = req.params
    const user = req.user!

    // 1. Find node — must be a remote Trusted Home
    const [node] = await db.select().from(nodes).where(eq(nodes.id, nodeId))
    if (!node) {
      reply.status(404)
      return err('Node not found')
    }
    if (node.kind !== 'remote' || !node.base_url || !node.api_token_encrypted) {
      reply.status(404)
      return err('Node not found')
    }

    // 2. Find media item — must belong to this node
    const [item] = await db
      .select({ id: mediaItems.id, library_id: mediaItems.library_id })
      .from(mediaItems)
      .innerJoin(libraries, eq(mediaItems.library_id, libraries.id))
      .where(
        and(
          eq(mediaItems.id, mediaId),
          eq(libraries.node_id, nodeId)
        )
      )

    if (!item) {
      reply.status(404)
      return err('Media item not found')
    }

    // 3. Check can_play permission for the remote library (admins bypass)
    const allowed = await canPlayLibrary(user, item.library_id, db)
    if (!allowed) {
      reply.status(403)
      return err('Playback not permitted for this library')
    }

    // 4. Decrypt stored token (server-side only — never sent to browser)
    let rawToken: string
    try {
      rawToken = decryptApiKey(node.api_token_encrypted, dataDir)
    } catch {
      reply.status(502)
      return err('Unable to access media from this Home')
    }

    // 5. Build upstream URL from stored node address ONLY (SSRF prevention)
    const upstreamUrl = `${node.base_url}/api/v1/federation/media/${mediaId}/stream`

    // 6. Forward only Range header from browser to upstream
    const upstreamHeaders: Record<string, string> = {
      Authorization: `Bearer ${rawToken}`,
    }
    const rangeHeader = req.headers.range
    if (rangeHeader) {
      upstreamHeaders['Range'] = rangeHeader
    }

    // 7. Make upstream request with timeout tied to AbortController
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), config.trustedHomeProxyRequestTimeoutMs)

    // Abort upstream if browser disconnects
    req.raw.on('close', () => controller.abort())

    let upstreamRes: Response
    try {
      upstreamRes = await fetch(
        req.method === 'HEAD' ? upstreamUrl : upstreamUrl,
        {
          method: req.method as 'GET' | 'HEAD',
          headers: upstreamHeaders,
          signal: controller.signal,
        }
      )
    } catch (fetchErr) {
      clearTimeout(timeoutId)
      const classified = classifyPlaybackError(fetchErr)
      void recordPlaybackIssue(nodeId, 'trusted_home_proxy', classified.code, classified.safeMessage)
      recordAuditEvent(db, { action: 'playback_proxy_attempt', result: 'error', reasonCode: 'proxy_attempt_failed', nodeId })
      reply.status(502)
      return err('Unable to reach this Home')
    } finally {
      clearTimeout(timeoutId)
    }

    // 8. Map upstream status codes
    const upstreamStatus = upstreamRes.status

    if (upstreamStatus === 401 || upstreamStatus === 403) {
      const classified = classifyPlaybackError(null, upstreamStatus)
      void recordPlaybackIssue(nodeId, 'trusted_home_proxy', classified.code, classified.safeMessage)
      recordAuditEvent(db, { action: 'playback_proxy_attempt', result: 'error', reasonCode: 'proxy_attempt_failed', nodeId })
      reply.status(502)
      return err('Unable to access media from this Home')
    }

    if (upstreamStatus === 404) {
      reply.status(404)
      return err('Media unavailable from this Home')
    }

    if (upstreamStatus === 416) {
      // Forward 416 with Content-Range if present
      const cr = upstreamRes.headers.get('content-range')
      if (cr) reply.header('Content-Range', cr)
      const classified = classifyPlaybackError(null, upstreamStatus)
      void recordPlaybackIssue(nodeId, 'trusted_home_proxy', classified.code, classified.safeMessage)
      recordAuditEvent(db, { action: 'playback_proxy_attempt', result: 'error', reasonCode: 'proxy_attempt_failed', nodeId })
      reply.status(416)
      return reply.send()
    }

    if (upstreamStatus >= 500) {
      const classified = classifyPlaybackError(null, upstreamStatus)
      void recordPlaybackIssue(nodeId, 'trusted_home_proxy', classified.code, classified.safeMessage)
      recordAuditEvent(db, { action: 'playback_proxy_attempt', result: 'error', reasonCode: 'proxy_attempt_failed', nodeId })
      reply.status(502)
      return err('Remote Home is temporarily unavailable')
    }

    if (upstreamStatus !== 200 && upstreamStatus !== 206) {
      const classified = classifyPlaybackError(null, upstreamStatus)
      void recordPlaybackIssue(nodeId, 'trusted_home_proxy', classified.code, classified.safeMessage)
      recordAuditEvent(db, { action: 'playback_proxy_attempt', result: 'error', reasonCode: 'proxy_attempt_failed', nodeId })
      reply.status(502)
      return err('Remote Home is temporarily unavailable')
    }

    // 9. Forward ONLY safe headers from upstream to browser
    const SAFE_UPSTREAM_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges']
    for (const h of SAFE_UPSTREAM_HEADERS) {
      const val = upstreamRes.headers.get(h)
      if (val !== null) {
        reply.header(h, val)
      }
    }

    reply.status(upstreamStatus)

    // Clear active playback issue on success
    void clearPlaybackIssue(nodeId)
    // Only audit initial (non-continuation) requests — Range from byte 0 or no Range header
    const rangeVal = req.headers.range ?? ''
    const isInitialRequest = !rangeVal || rangeVal.startsWith('bytes=0-')
    if (isInitialRequest) {
      recordAuditEvent(db, { action: 'playback_proxy_attempt', result: 'success', reasonCode: 'proxy_attempt_success', nodeId })
    }

    // HEAD: headers only, no body
    if (req.method === 'HEAD') {
      return reply.send()
    }

    // 10. Stream body — pipe upstream response body to reply
    if (!upstreamRes.body) {
      return reply.send()
    }

    // Use Node.js stream from fetch response body
    const { Readable } = await import('stream')
    const readable = Readable.fromWeb(upstreamRes.body as import('stream/web').ReadableStream<Uint8Array>)

    // Destroy readable if browser disconnects
    req.raw.on('close', () => readable.destroy())

    return reply.send(readable)
  }

  app.get<{ Params: { nodeId: string; mediaId: string } }>(
    '/:nodeId/media/:mediaId/stream',
    { preHandler: requireAuth },
    handleNodeMediaStream
  )

  app.head<{ Params: { nodeId: string; mediaId: string } }>(
    '/:nodeId/media/:mediaId/stream',
    { preHandler: requireAuth },
    handleNodeMediaStream
  )

  // ─── Viewer-side remote progress proxy ────────────────────────────────────────

  /**
   * GET /nodes/:nodeId/media/:mediaId/remote-progress
   *
   * Proxies a remote watch-progress read from a Trusted Home to the authenticated user.
   * The response represents what the source Home has stored for progress pushed from us.
   *
   * Auth: session cookie (standard user auth).
   *
   * Security:
   *   - Requires session auth
   *   - Node must be a remote Trusted Home
   *   - Media item must belong to nodeId (cross-node confusion prevention)
   *   - User must have can_play for the library (admins bypass)
   *   - Node must have progress_sync_enabled && allow_progress_push (sync relationship established)
   *   - Upstream URL built ONLY from stored node.base_url (SSRF prevention)
   *   - Federation token is server-side only — never in browser response
   *   - Upstream 401/403 → 502 with safe message (no auth detail leaked)
   *   - Upstream 404 → { available: false } (not an error)
   *   - Network/timeout/5xx → { available: false, error: 'source_unavailable' }
   *   - NEVER includes: federation token, Authorization value, upstream body on error,
   *     stack trace, remote base_url, filesystem path
   */
  app.get<{ Params: { nodeId: string; mediaId: string } }>(
    '/:nodeId/media/:mediaId/remote-progress',
    { preHandler: requireAuth },
    async (req, reply) => {
      const { nodeId, mediaId } = req.params
      const user = req.user!

      // 1. Find node — must be remote Trusted Home
      const [node] = await db.select().from(nodes).where(eq(nodes.id, nodeId))
      if (!node) {
        reply.status(404)
        return err('Node not found')
      }
      if (node.kind !== 'remote' || !node.base_url || !node.api_token_encrypted) {
        reply.status(404)
        return err('Node not found')
      }

      // 2. Find media item — must belong to this node
      const [item] = await db
        .select({ id: mediaItems.id, library_id: mediaItems.library_id })
        .from(mediaItems)
        .innerJoin(libraries, eq(mediaItems.library_id, libraries.id))
        .where(
          and(
            eq(mediaItems.id, mediaId),
            eq(libraries.node_id, nodeId)
          )
        )

      if (!item) {
        reply.status(404)
        return err('Media item not found')
      }

      // 3. Check can_play permission
      const allowed = await canPlayLibrary(user, item.library_id, db)
      if (!allowed) {
        reply.status(403)
        return err('Playback not permitted for this library')
      }

      // 4. Require progress sync relationship to be established (push means we send TO source)
      if (!node.progress_sync_enabled || !node.allow_progress_push) {
        // No sync relationship — return available:false (not an error)
        return ok({ available: false as const })
      }

      // 5. Decrypt federation token (server-side only — never in response)
      let rawToken: string
      try {
        rawToken = decryptApiKey(node.api_token_encrypted, dataDir)
      } catch {
        reply.status(502)
        return err('Unable to access remote progress from this Home')
      }

      // 6. Build upstream URL from stored node.base_url ONLY (SSRF prevention)
      const upstreamUrl = `${node.base_url}/api/v1/federation/media/${mediaId}/remote-progress`

      // ── Read attempt helper — one server-to-server request for a given identity ──
      // identityHash === null → node-aggregate read. Otherwise a user-mode read with
      // the opaque hash carried in federation HEADERS only — never a URL query
      // parameter, never logged, never audited, never returned to the browser.
      type ReadOutcome =
        | { kind: 'progress'; positionSeconds?: number; durationSeconds?: number; watched?: boolean; updatedAt?: string }
        | { kind: 'unavailable' }        // definitive miss — no row for this identity
        | { kind: 'source_unavailable' } // transient/remote/parse error
        | { kind: 'auth_error' }         // 401/403

      async function attemptRemoteProgressRead(identityHash: string | null): Promise<ReadOutcome> {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${rawToken}`,
          'X-Caller-Node-Id': localNodeId,
        }
        if (identityHash) {
          headers['X-Viewer-Identity-Kind'] = 'user'
          headers['X-Viewer-Identity-Version'] = 'v1'
          headers['X-Viewer-Identity-Hash'] = identityHash
        }

        const controller = new AbortController()
        const timeoutId = setTimeout(() => controller.abort(), config.trustedHomeProxyRequestTimeoutMs)
        let res: Response
        try {
          res = await fetch(upstreamUrl, { method: 'GET', headers, signal: controller.signal })
        } catch {
          return { kind: 'source_unavailable' }
        } finally {
          clearTimeout(timeoutId)
        }

        if (res.status === 401 || res.status === 403) return { kind: 'auth_error' }
        if (res.status === 404) return { kind: 'unavailable' }
        if (res.status >= 500 || !res.ok) return { kind: 'source_unavailable' }

        let body: { ok: boolean; data?: { remoteProgress?: { available: boolean; positionSeconds?: number; durationSeconds?: number | null; watched?: boolean; updatedAt?: string } } }
        try {
          body = (await res.json()) as typeof body
        } catch {
          return { kind: 'source_unavailable' }
        }
        if (!body.ok || !body.data?.remoteProgress) return { kind: 'source_unavailable' }
        const rp = body.data.remoteProgress
        if (!rp.available) return { kind: 'unavailable' }
        return {
          kind: 'progress',
          positionSeconds: typeof rp.positionSeconds === 'number' ? rp.positionSeconds : undefined,
          durationSeconds: typeof rp.durationSeconds === 'number' ? rp.durationSeconds : undefined,
          watched: typeof rp.watched === 'boolean' ? rp.watched : undefined,
          updatedAt: typeof rp.updatedAt === 'string' ? rp.updatedAt : undefined,
        }
      }

      // 7. Decide identity mode. scope is a safe label ('user' | 'node'); the hash is
      //    derived server-side and never returned to the browser.
      let identityScope: 'user' | 'node' = 'node'
      let currentHash: string | null = null
      if (node.allow_progress_user_identity) {
        try {
          currentHash = deriveViewerIdentityHash(resolveViewerIdentitySecret(), localNodeId, user.id)
          identityScope = 'user'
        } catch {
          // Secret unavailable while per-user identity is enabled. Do NOT fall back to a
          // node-aggregate read: the aggregate is household-wide progress and returning it
          // here would present another member's position as this profile's own. Degrade to
          // "no remote progress" (never an error — playback must not break).
          return ok({ available: false as const, error: 'identity_unavailable' as const })
        }
      }

      // identityKeyState is a safe continuity label only — never the hash or secret.
      const toSafeProgress = (
        o: Extract<ReadOutcome, { kind: 'progress' }>,
        keyState?: 'current_secret_match' | 'previous_secret_match'
      ) =>
        ok({
          available: true as const,
          scope: identityScope,
          ...(keyState ? { identityKeyState: keyState } : {}),
          positionSeconds: o.positionSeconds,
          durationSeconds: o.durationSeconds,
          watched: o.watched,
          updatedAt: o.updatedAt,
        })

      // 8. First attempt — current secret (or node mode).
      const outcome = await attemptRemoteProgressRead(currentHash)
      if (outcome.kind === 'auth_error') {
        reply.status(502)
        return err('Unable to access remote progress from this Home')
      }
      if (outcome.kind === 'progress') {
        return toSafeProgress(outcome, identityScope === 'user' ? 'current_secret_match' : undefined)
      }

      // 9. Rotation continuity: in user mode, on a definitive miss, retry once with the
      //    PREVIOUS secret if configured. Finds per-user rows written under the prior
      //    key after a rotation. No bulk migration — the next progress push naturally
      //    creates a current-secret row. The previous hash travels in headers only.
      if (identityScope === 'user' && outcome.kind === 'unavailable') {
        const prevSecret = resolveViewerIdentityPreviousSecret()
        if (prevSecret) {
          const prevHash = deriveViewerIdentityHash(prevSecret, localNodeId, user.id)
          if (prevHash !== currentHash) {
            const prevOutcome = await attemptRemoteProgressRead(prevHash)
            if (prevOutcome.kind === 'auth_error') {
              reply.status(502)
              return err('Unable to access remote progress from this Home')
            }
            if (prevOutcome.kind === 'progress') {
              return toSafeProgress(prevOutcome, 'previous_secret_match')
            }
          }
        }
      }

      // 10. No usable progress — safe degradation. Never surface upstream details.
      if (outcome.kind === 'source_unavailable') {
        return ok({ available: false as const, error: 'source_unavailable' as const })
      }
      return ok({ available: false as const })
    }
  )

  // ─── Playback source refresh endpoint ─────────────────────────────────────────

  /**
   * GET /nodes/:nodeId/media/:mediaId/playback-source
   *
   * Returns a fresh PlaybackSource for a remote media item.
   * Called by the player when the existing signed URL is about to expire.
   *
   * Auth resolution (evaluated in order; the first valid path wins):
   *
   *   Path A — Signed refresh token (?rt=<token>):
   *     - Token is verified with verifyPlaybackRefreshToken
   *     - Scope check: payload.nodeId === params.nodeId && payload.mediaId === params.mediaId
   *       (checked BEFORE permission lookup to prevent oracle attacks)
   *     - userId extracted from payload.sub; can_play still enforced
   *     - Returns 401 on any token error (all error variants map to the same 401 — no oracle)
   *
   *   Path B — Session cookie (no ?rt param):
   *     - Standard session auth via requireAuth; userId from session
   *
   *   Neither present — 401.
   *
   * Security:
   *   - Returns 503 if proxy is disabled
   *   - Verifies node is a remote Trusted Home
   *   - Verifies mediaItem.library belongs to nodeId (cross-node confusion prevention)
   *   - Checks can_play permission even with a valid signed token
   *   - Response MUST NOT contain: decrypted federation token, Authorization value,
   *     remote base URL, filesystem path, raw upstream error, stack trace, signing secret
   *   - Refresh response contains a fresh signed token (rotated nonce/iat/exp)
   *   - All token comparison uses timingSafeEqual (constant-time)
   *   - Token error details NEVER logged beyond {nonce, nodeId, mediaId, error}
   */
  app.get<{
    Params: { nodeId: string; mediaId: string }
    Querystring: { rt?: string }
  }>(
    '/:nodeId/media/:mediaId/playback-source',
    // No preHandler — auth is resolved manually below to support token-only path
    async (req, reply) => {
      // ── Step 1: feature gate ────────────────────────────────────────────────
      if (!config.trustedHomePlaybackProxyEnabled) {
        reply.status(503)
        return err('Trusted Home playback proxy is disabled')
      }

      const { nodeId, mediaId } = req.params
      const rtParam = req.query.rt

      // ── Step 2: auth resolution ─────────────────────────────────────────────
      let resolvedUserId: string
      let resolvedSessionBinding: string

      if (rtParam) {
        // Path A: signed refresh token
        const signingSecret = resolvePlaybackRefreshSecret()
        const verifyResult = verifyPlaybackRefreshToken(rtParam, signingSecret)

        if (!verifyResult.ok) {
          // Map ALL token errors to generic 401 — no oracle (never reveal expired vs tampered)
          reply.status(401)
          return err('Authentication required')
        }

        const tokenPayload = verifyResult.payload

        // Scope check BEFORE permission lookup (prevents oracle attacks)
        if (tokenPayload.nodeId !== nodeId || tokenPayload.mediaId !== mediaId) {
          reply.status(401)
          return err('Authentication required')
        }

        resolvedUserId = tokenPayload.sub
        resolvedSessionBinding = tokenPayload.sid

      } else {
        // Path B: session cookie
        const rawSessionToken = req.cookies?.[COOKIE_NAME]
        if (!rawSessionToken) {
          reply.status(401)
          return err('Authentication required')
        }

        const { validateSession } = await import('../services/auth/sessions')
        const sessionResult = await validateSession(db, rawSessionToken)
        if (!sessionResult) {
          reply.status(401)
          return err('Authentication required')
        }

        // Load user and verify not disabled
        const [sessionUser] = await db
          .select({ id: users.id, disabled: users.disabled, username: users.username, role: users.role })
          .from(users)
          .where(eq(users.id, sessionResult.userId))
          .limit(1)

        if (!sessionUser || sessionUser.disabled !== 0 || !sessionUser.username) {
          reply.status(401)
          return err('Authentication required')
        }

        resolvedUserId = sessionUser.id
        // Derive session binding from the raw token so future refresh tokens bind to this session
        resolvedSessionBinding = deriveSessionBinding(rawSessionToken)
      }

      // ── Step 3: resolve user record for permission check ────────────────────
      const [userRecord] = await db
        .select({ id: users.id, role: users.role, display_name: users.display_name, username: users.username })
        .from(users)
        .where(eq(users.id, resolvedUserId))
        .limit(1)

      if (!userRecord || !userRecord.username) {
        reply.status(401)
        return err('Authentication required')
      }

      const resolvedUser = {
        id: userRecord.id,
        username: userRecord.username,
        displayName: userRecord.display_name,
        role: userRecord.role as 'admin' | 'user',
      }

      // ── Step 4: find node — must be a remote Trusted Home ──────────────────
      const [node] = await db.select().from(nodes).where(eq(nodes.id, nodeId))
      if (!node) {
        reply.status(404)
        return err('Node not found')
      }
      if (node.kind !== 'remote' || !node.base_url || !node.api_token_encrypted) {
        reply.status(404)
        return err('Node not found')
      }

      // ── Step 5: find media item — must belong to this node ─────────────────
      const [item] = await db
        .select({ id: mediaItems.id, library_id: mediaItems.library_id })
        .from(mediaItems)
        .innerJoin(libraries, eq(mediaItems.library_id, libraries.id))
        .where(
          and(
            eq(mediaItems.id, mediaId),
            eq(libraries.node_id, nodeId)
          )
        )

      if (!item) {
        reply.status(404)
        return err('Media item not found')
      }

      // ── Step 6: enforce can_play even with a valid signed token ─────────────
      const allowed = await canPlayLibrary(resolvedUser, item.library_id, db)
      if (!allowed) {
        reply.status(403)
        return err('Playback not permitted for this library')
      }

      // ── Step 7: decrypt federation token (server-side only — never browser) ─
      let rawFederationToken: string
      try {
        rawFederationToken = decryptApiKey(node.api_token_encrypted, dataDir)
      } catch {
        reply.status(502)
        return err('Unable to access media from this Home')
      }

      // ── Step 8: fetch fresh playback intent from remote ─────────────────────
      interface PlaybackIntentResult {
        status: 'ready' | 'unavailable' | 'unsupported'
        streamUrl?: string
        expiresAt?: string
        mediaFileId?: string
        contentType?: string | null
        container?: string | null
      }

      let intentResult: PlaybackIntentResult | null = null

      try {
        const res = await fetch(`${node.base_url}/api/v1/federation/playback-intent`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${rawFederationToken}`,
          },
          body: JSON.stringify({ mediaItemId: mediaId, requestedMode: 'direct' }),
          signal: AbortSignal.timeout(15000),
        })
        if (res.ok) {
          const json = await res.json() as { ok: boolean; data: PlaybackIntentResult }
          if (json.ok) intentResult = json.data
        }
      } catch {
        reply.status(502)
        return err('Unable to reach this Home')
      }

      if (!intentResult || intentResult.status !== 'ready' || !intentResult.streamUrl || !intentResult.expiresAt) {
        reply.status(503)
        return err('Media is not available for playback from this Home')
      }

      const readyResult = intentResult as Required<Pick<PlaybackIntentResult, 'streamUrl' | 'expiresAt'>> & PlaybackIntentResult

      // ── Step 9: build proxy stream URL ─────────────────────────────────────
      const proxyStreamUrl = `/api/v1/nodes/${nodeId}/media/${mediaId}/stream`

      // ── Step 10: compute refresh metadata ──────────────────────────────────
      const now = new Date()
      const expiry = new Date(readyResult.expiresAt)
      const ttlSeconds = Math.max(0, Math.floor((expiry.getTime() - now.getTime()) / 1000))
      const fraction = ttlSeconds < 120 ? 0.5 : 0.75
      const refreshAfter = new Date(now.getTime() + ttlSeconds * fraction * 1000).toISOString()

      // ── Step 11: sign a FRESH refresh token (rotated nonce/iat/exp) ─────────
      const signingSecret = resolvePlaybackRefreshSecret()
      const freshRefreshToken = signPlaybackRefreshToken(
        {
          sub: resolvedUserId,
          sid: resolvedSessionBinding,
          nodeId,
          mediaId,
        },
        signingSecret,
        config.trustedHomePlaybackRefreshTokenTtlMs
      )
      // refreshUrl carries the signed token — it is scoped, time-limited, tamper-resistant
      const refreshUrl = `/api/v1/nodes/${nodeId}/media/${mediaId}/playback-source?rt=${freshRefreshToken}`

      // ── Step 12: determine fallback — only expose directStreamUrl when not private
      const warnings: string[] = []
      let fallbackStreamUrl: string | undefined

      if (!isPrivateUrl(node.base_url)) {
        fallbackStreamUrl = readyResult.streamUrl
      } else {
        warnings.push('Remote Home address appears to be on a private network — browser may not be able to reach it directly.')
      }

      // ── Step 13: build response ─────────────────────────────────────────────
      // MUST NOT contain: federation token, Authorization value, filesystem path,
      // remote base URL (beyond the directStreamUrl from the remote node itself),
      // signing secret, raw upstream error, stack trace
      const source = {
        mode: 'trusted_home_proxy' as const,
        streamUrl: proxyStreamUrl,
        refreshUrl,
        recommended: true,
        expiresAt: readyResult.expiresAt,
        refreshAfter,
        tokenTtlSeconds: ttlSeconds,
        warnings,
        capabilities: {
          supportsRange: true,
          supportsRefresh: true,
          supportsFallback: !!fallbackStreamUrl,
          supportsTranscode: false as const,
        },
        // Fields expected by RemoteDirectPlaybackSource shape in the player
        code: 'remote_direct' as const,
        sourceType: 'remote_direct' as const,
        nodeId,
        nodeName: node.name,
        proxyStreamUrl,
        ...(fallbackStreamUrl ? { directStreamUrl: fallbackStreamUrl } : {}),
        mediaFileId: readyResult.mediaFileId ?? '',
        contentType: readyResult.contentType ?? null,
        container: readyResult.container ?? null,
      }

      return ok(source)
    }
  )
}
