/**
 * Trusted Home invite flow — admin-only endpoints.
 *
 * POST   /api/v1/trusted-home-invites          — create invite
 * GET    /api/v1/trusted-home-invites          — list invites (no token)
 * DELETE /api/v1/trusted-home-invites/:id      — revoke invite
 * POST   /api/v1/trusted-homes/accept-invite   — accept invite, connect remote home
 */

import type { FastifyInstance, FastifyReply } from 'fastify'
import { createHash, randomBytes } from 'crypto'
import { eq } from 'drizzle-orm'
import { trustedHomeInvites, nodes } from '../db/schema'
import { ok, err } from '../lib/response'
import type { DrizzleDB } from '../db/client'
import { makeRequireAdmin } from '../middleware/auth'
import { recordAuditEvent } from '../services/federation/auditEvents'
import { encryptApiKey, deriveDomainSecret } from '../services/integrations/encryption'
import { checkRemoteHealth } from '../services/federation/healthCheck'
import { fetchRemoteCapabilities } from '../services/federation/capabilities'
import { fetchRemoteCatalog, importCatalog } from '../services/federation/catalogSync'
import { config, isLoopbackUrl } from '../config'

const MAX_EXPIRY_DAYS = 90

const INVITE_MESSAGES: Record<string, string> = {
  invite_invalid: 'This invite is not valid. Check that you pasted the whole invite, or ask for a new one.',
  invite_revoked: 'This invite was revoked. Ask the other Home\'s admin for a new one.',
  invite_expired: 'This invite has expired. Ask the other Home\'s admin for a new one.',
  invite_used: 'This invite has already been used. Ask the other Home\'s admin for a new one.',
  invite_already_connected: 'This Home is already connected to the other Home.',
  invite_bad_request: 'The connection request was not accepted. Update Helix on both Homes and try again.',
}

/** Machine-readable denial code from a source Home's error body (never its message text). */
async function upstreamCode(res: Response): Promise<string | undefined> {
  try {
    const body = await res.json() as { details?: { code?: unknown } }
    const code = body.details?.code
    return typeof code === 'string' && /^[a-z_]{1,40}$/.test(code) ? code : undefined
  } catch {
    return undefined
  }
}

/** Best-effort: tell the source to end a relationship we could not store. Never throws. */
async function endRemoteRelationship(serverAddress: string, credential: string): Promise<void> {
  try {
    await fetch(`${serverAddress}/api/v1/federation/relationship`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${credential}` },
      signal: AbortSignal.timeout(5000),
    })
  } catch { /* best effort */ }
}

function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex')
}

/**
 * Encode arbitrary JSON as base64url (no padding).
 */
function toBase64url(obj: unknown): string {
  const json = JSON.stringify(obj)
  return Buffer.from(json, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

/**
 * Decode base64url → parsed JSON, or null on failure.
 */
function fromBase64url(encoded: string): unknown {
  try {
    const padded =
      encoded.replace(/-/g, '+').replace(/_/g, '/') +
      '='.repeat((4 - (encoded.length % 4)) % 4)
    const json = Buffer.from(padded, 'base64').toString('utf8')
    return JSON.parse(json)
  } catch {
    return null
  }
}

/**
 * Shape of the invite object returned once at creation.
 */
export interface InvitePayload {
  helix_invite: '1'
  home_name: string
  server_address: string
  token: string
  invite_id: string
  label: string | null
  expires_at: string | null
  generated_at: string
  warning: string
}

/**
 * Safe representation returned from list / after creation (no raw token).
 */
export interface InviteSummary {
  id: string
  label: string | null
  created_at: number
  expires_at: number | null
  used_at: number | null
  revoked_at: number | null
  used_by_home_name: string | null
  used_by_address: string | null
  created_by_user_id: string
  /** pending → accepted (redeemed) / expired / revoked. Accepted invites never affect their relationship. */
  status: 'pending' | 'accepted' | 'expired' | 'revoked'
  /** The relationship this invite established (if accepted); manage it under Connected Homes. */
  relationship_node_id: string | null
}

function sanitizeInvite(row: typeof trustedHomeInvites.$inferSelect): InviteSummary {
  return {
    id: row.id,
    label: row.label,
    created_at: row.created_at,
    expires_at: row.expires_at ?? null,
    used_at: row.used_at ?? null,
    revoked_at: row.revoked_at ?? null,
    used_by_home_name: row.used_by_home_name ?? null,
    used_by_address: row.used_by_address ?? null,
    created_by_user_id: row.created_by_user_id,
    status: row.used_at !== null ? 'accepted'
      : row.revoked_at !== null ? 'revoked'
      : row.expires_at !== null && row.expires_at < Date.now() ? 'expired'
      : 'pending',
    relationship_node_id: row.redeemed_node_id ?? null,
  }
}

export async function trustedHomeInviteRoutes(
  app: FastifyInstance,
  opts: {
    db: DrizzleDB
    localNodeId: string
    dataDir: string
    baseUrl?: string | null
  }
) {
  const { db, localNodeId, dataDir } = opts
  const requireAdmin = makeRequireAdmin(db)

  // ─── POST /trusted-home-invites ───────────────────────────────────────────────
  app.post<{
    Body: { label?: string; expires_in_days?: number }
  }>('/', { preHandler: requireAdmin }, async (req, reply) => {
    const { label, expires_in_days } = req.body ?? {}

    // Validate expiry
    let expiresAtMs: number | null = null
    if (expires_in_days !== undefined) {
      const days = Number(expires_in_days)
      if (!Number.isFinite(days) || days < 1 || days > MAX_EXPIRY_DAYS) {
        reply.status(400)
        return err(`expires_in_days must be between 1 and ${MAX_EXPIRY_DAYS}`)
      }
      expiresAtMs = Date.now() + days * 86400_000
    }

    // Resolve local node name for invite payload
    const [localNode] = await db
      .select({ name: nodes.name })
      .from(nodes)
      .where(eq(nodes.id, localNodeId))

    const homeName = localNode?.name ?? 'Helix'

    // Determine server address and warn if not safe
    const serverAddress =
      opts.baseUrl ?? config.baseUrl ?? null

    let baseUrlWarning: string | undefined
    if (!serverAddress) {
      baseUrlWarning = 'BASE_URL is not configured on this home. The invite will not include a server address — the connecting admin will need to enter it manually.'
    } else if (isLoopbackUrl(serverAddress)) {
      baseUrlWarning = 'BASE_URL is set to a loopback address. Remote homes will not be able to reach this server. Set BASE_URL to a LAN, VPN, or HTTPS reverse-proxy URL.'
    }

    // Generate token
    const rawToken = randomBytes(32).toString('hex')
    const tokenHash = hashToken(rawToken)
    const now = Date.now()
    const id = crypto.randomUUID()

    await db.insert(trustedHomeInvites).values({
      id,
      token_hash: tokenHash,
      label: label ?? null,
      expires_at: expiresAtMs,
      used_at: null,
      revoked_at: null,
      created_by_user_id: req.user!.id,
      created_at: now,
      updated_at: now,
    })
    recordAuditEvent(db, { action: 'invite_created', result: 'success', reasonCode: 'invite_created' })

    const payload: InvitePayload = {
      helix_invite: '1',
      home_name: homeName,
      server_address: serverAddress ?? '',
      token: rawToken,
      invite_id: id,
      label: label ?? null,
      expires_at: expiresAtMs ? new Date(expiresAtMs).toISOString() : null,
      generated_at: new Date(now).toISOString(),
      warning:
        'Share this invite only with the admin of a trusted Helix home. ' +
        'It grants server-to-server access to your configured libraries. ' +
        'Treat it like a password.',
    }

    const compact = toBase64url(payload)

    return ok({
      invite: payload,
      compact,
      ...(baseUrlWarning ? { base_url_warning: baseUrlWarning } : {}),
    })
  })

  // ─── GET /trusted-home-invites ────────────────────────────────────────────────
  app.get('/', { preHandler: requireAdmin }, async () => {
    const rows = await db
      .select()
      .from(trustedHomeInvites)
      .orderBy(trustedHomeInvites.created_at)
    return ok(rows.map(sanitizeInvite))
  })

  // ─── DELETE /trusted-home-invites/:id ─────────────────────────────────────────
  app.delete<{ Params: { id: string } }>(
    '/:id',
    { preHandler: requireAdmin },
    async (req, reply: FastifyReply) => {
      const [row] = await db
        .select()
        .from(trustedHomeInvites)
        .where(eq(trustedHomeInvites.id, req.params.id))

      if (!row) {
        reply.status(404)
        return err('Invite not found')
      }

      // An accepted invitation has already done its job. Revoking it must not (and does not)
      // disconnect the relationship it established — that is revoked under Connected Homes.
      if (row.used_at !== null) {
        recordAuditEvent(db, { action: 'invite_revoked', result: 'skipped', reasonCode: 'invite_revoke_noop_used' })
        return ok({ revoked: false, already_used: true, id: req.params.id })
      }

      const now = Date.now()
      await db
        .update(trustedHomeInvites)
        .set({ revoked_at: row.revoked_at ?? now, updated_at: now })
        .where(eq(trustedHomeInvites.id, req.params.id))
      recordAuditEvent(db, { action: 'invite_revoked', result: 'success', reasonCode: 'invite_revoked_unused' })

      return ok({ revoked: true, id: req.params.id })
    }
  )
}

export async function acceptInviteRoutes(
  app: FastifyInstance,
  opts: {
    db: DrizzleDB
    localNodeId: string
    dataDir: string
    baseUrl?: string | null
  }
) {
  const { db, dataDir } = opts
  const requireAdmin = makeRequireAdmin(db)

  // ─── POST /trusted-homes/accept-invite ───────────────────────────────────────
  app.post<{ Body: { invite?: string; syncNow?: boolean } }>(
    '/accept-invite',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const { invite: inviteRaw, syncNow = false } = req.body ?? {}

      if (!inviteRaw || typeof inviteRaw !== 'string') {
        reply.status(400)
        return err('invite field is required (base64url compact form or JSON string)')
      }

      // Try to parse — accept either raw JSON or base64url
      let parsed: unknown
      const trimmed = inviteRaw.trim()
      if (trimmed.startsWith('{')) {
        try {
          parsed = JSON.parse(trimmed)
        } catch {
          reply.status(400)
          return err('Invite JSON is malformed')
        }
      } else {
        parsed = fromBase64url(trimmed)
        if (!parsed) {
          reply.status(400)
          return err('Invite string is not valid base64url JSON')
        }
      }

      // Validate required fields
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        !('helix_invite' in parsed) ||
        !('server_address' in parsed) ||
        !('token' in parsed) ||
        !('invite_id' in parsed)
      ) {
        reply.status(400)
        return err('Invite is missing required fields (helix_invite, server_address, token, invite_id)')
      }

      const inv = parsed as Record<string, unknown>

      if (inv.helix_invite !== '1') {
        reply.status(400)
        return err(`Unsupported invite version: ${String(inv.helix_invite)}`)
      }

      const serverAddress = String(inv.server_address ?? '').trim()
      const rawToken = String(inv.token ?? '').trim()
      const homeName = String(inv.home_name ?? 'Remote Helix').trim()

      if (!serverAddress) {
        reply.status(400)
        return err('Invite server_address is empty. The inviting home may not have BASE_URL configured.')
      }

      try {
        new URL(serverAddress)
      } catch {
        reply.status(400)
        return err('Invite server_address is not a valid URL')
      }

      if (!rawToken) {
        reply.status(400)
        return err('Invite token is empty')
      }

      // Deduplication — check if this server_address is already connected
      const existing = await db
        .select({ id: nodes.id, name: nodes.name, status: nodes.status })
        .from(nodes)
        .where(eq(nodes.base_url, serverAddress))

      const existingRemote = existing.find((n) => n.id !== opts.localNodeId)
      if (existingRemote) {
        return ok({
          already_connected: true,
          message: `A Trusted Home at ${serverAddress} is already registered as "${existingRemote.name}".`,
          node_id: existingRemote.id,
          node_name: existingRemote.name,
          node_status: existingRemote.status,
        })
      }

      // ── 1. Verify (non-consuming) ─────────────────────────────────────────────
      // Confirms the invitation is genuine and usable. Verification alone grants nothing.
      try {
        const verifyRes = await fetch(
          `${serverAddress}/api/v1/federation/invites/verify`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${rawToken}` },
            signal: AbortSignal.timeout(10000),
          }
        )
        if (!verifyRes.ok) {
          const code = await upstreamCode(verifyRes)
          // A used invitation may still be recoverable by its own redeemer (lost response):
          // let the redeem step decide, and report safely if it refuses.
          if (code !== 'invite_used') {
            reply.status(403)
            return err(INVITE_MESSAGES[code ?? ''] ?? INVITE_MESSAGES.invite_invalid, { code: code ?? 'invite_invalid' })
          }
        }
      } catch {
        reply.status(502)
        return err('Cannot reach the other Home to check this invite. Check the address and that it is online, then try again.', { code: 'unreachable' })
      }

      // ── 2. Redeem ─────────────────────────────────────────────────────────────
      // The source claims the single-use invitation and issues a credential for THIS
      // relationship only. The proof is stable per (this Home, invitation), so a retry
      // after a lost response proves it is the same redeemer.
      const inviteIdForProof = String(inv.invite_id ?? '')
      const proof = deriveDomainSecret(dataDir, `redeem:${inviteIdForProof}`)
      let credential: string
      try {
        const redeemRes = await fetch(
          `${serverAddress}/api/v1/federation/invites/consume`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${rawToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              connecting_home_node_id: opts.localNodeId,
              connecting_home_name: (await db.select({ name: nodes.name }).from(nodes).where(eq(nodes.id, opts.localNodeId)))[0]?.name ?? 'Helix',
              connecting_home_address: opts.baseUrl ?? config.baseUrl ?? '',
              redemption_proof: proof,
            }),
            signal: AbortSignal.timeout(10000),
          }
        )
        if (!redeemRes.ok) {
          const code = await upstreamCode(redeemRes)
          reply.status(redeemRes.status === 409 ? 409 : 403)
          return err(INVITE_MESSAGES[code ?? ''] ?? INVITE_MESSAGES.invite_invalid, { code: code ?? 'invite_invalid' })
        }
        const body = await redeemRes.json() as { data?: { relationship?: { credential?: string } } }
        const cred = body.data?.relationship?.credential
        if (typeof cred !== 'string' || cred.length < 32) throw new Error('bad redeem response')
        credential = cred
      } catch {
        reply.status(502)
        return err('The other Home did not complete the connection. If it was interrupted, try the same invite again in a few minutes; otherwise ask for a new invite.', { code: 'redeem_failed' })
      }

      // ── 3. Store the relationship (credential encrypted with existing protected storage) ──
      const nodeId = crypto.randomUUID()
      const nowIso = new Date().toISOString()
      const nowMs = Date.now()
      try {
        await db.insert(nodes).values({
          id: nodeId,
          name: homeName,
          kind: 'remote',
          base_url: serverAddress,
          status: 'unknown',
          api_token_encrypted: encryptApiKey(credential, dataDir),
          pairing_origin: 'invite',
          created_at: nowIso,
          updated_at: nowIso,
        })
      } catch {
        // Do not strand a relationship the source believes exists: end it there.
        await endRemoteRelationship(serverAddress, credential)
        reply.status(500)
        return err('The connection could not be saved on this Home. Ask for a new invite and try again.', { code: 'store_failed' })
      }

      // ── 4. First authenticated requests use the relationship credential ────────
      const health = await checkRemoteHealth(serverAddress, credential)
      const capabilities = health.online ? await fetchRemoteCapabilities(serverAddress, credential) : null
      await db.update(nodes).set({
        status: health.online ? 'online' : 'error',
        last_seen_at: health.online ? nowMs : null,
        capabilities_json: capabilities ? JSON.stringify(capabilities) : null,
        last_error: health.online ? null : 'unreachable',
        updated_at: new Date().toISOString(),
      }).where(eq(nodes.id, nodeId))
      const connectWarning = health.online
        ? undefined
        : 'Connected, but the other Home could not be reached just now. Use Test connection to retry.'

      // ── Optional sync-on-connect ──────────────────────────────────────────────
      let syncResult: { items_synced: number } | undefined
      let syncWarning: string | undefined

      if (syncNow && health.online) {
        try {
          const catalog = await fetchRemoteCatalog(serverAddress, credential)
          const imported = await importCatalog(nodeId, catalog, db)
          await db
            .update(nodes)
            .set({ last_sync_at: Date.now(), updated_at: new Date().toISOString() })
            .where(eq(nodes.id, nodeId))
          syncResult = { items_synced: imported.itemsSynced }
        } catch {
          syncWarning = 'Initial sync failed. The Home is connected — use Sync in the Trusted Homes panel to retry.'
        }
      }

      return ok({
        connected: true,
        node_id: nodeId,
        node_name: homeName,
        server_address: serverAddress,
        capabilities: capabilities ?? null,
        connection_status: health.online ? 'online' : 'unavailable',
        sync_available: true,
        ...(connectWarning ? { connect_warning: connectWarning } : {}),
        ...(syncResult ? { sync_result: syncResult } : {}),
        ...(syncWarning ? { sync_warning: syncWarning } : {}),
        message:
          'Trusted Home connected. After connecting, choose which libraries users can access from this home in Library settings.',
      })
    }
  )
}
