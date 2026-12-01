/**
 * Helix Offline — download leases (Wave V Phase 3).
 *
 * A lease authorises ONE native device session to hold ONE offline copy of ONE file for a bounded time.
 *  - Created only for a device session (never a web session), for a local file, and only when the user holds
 *    `can_download` (admins excepted) on the file's library. `can_play` alone never suffices.
 *  - Federated (Trusted Home) media is refused: no per-peer download grant exists, so remote downloads are off.
 *  - Short initial term (14 days, HELIX_DOWNLOAD_LEASE_DAYS), renewable while permissions still hold, with an
 *    absolute ceiling (90 days) after which the item must be authorised again.
 *  - Ends immediately for NEW transfers/renewals when the device is revoked, the user is disabled, permission is
 *    withdrawn, or the lease is released. A disconnected device cannot learn this; it keeps the bytes it already
 *    holds until its own lease expiry check or next sync. Already-copied media cannot be remotely deleted.
 *  - No long-lived credential is embedded: the file route is authenticated with the device's own access token.
 */
import { createHash } from 'crypto'
import { createReadStream, statSync } from 'fs'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { downloadLeases, downloadArtifacts, deviceSessions, libraryPermissions, libraries, mediaFiles, mediaItems, users } from '../db/schema'
import type { DrizzleDB } from '../db/client'
import { detectTools } from './playback/tools'
import { OPTIMIZED_TIERS, TIER_POLICY, estimateTierBytes, isOptimizedTier, requestArtifact, sourceInfo, touchArtifact, type ArtifactDenied } from './downloadArtifacts'

const DAY = 24 * 60 * 60 * 1000
export const LEASE_TTL_MS = Math.max(1, Number(process.env.HELIX_DOWNLOAD_LEASE_DAYS ?? 14)) * DAY
export const LEASE_MAX_MS = 90 * DAY
export const MAX_ACTIVE_LEASES_PER_DEVICE = 200
export const MAX_CONCURRENT_TRANSFERS_PER_DEVICE = 3
export const MAX_CONCURRENT_TRANSFERS_HOME = 8
export const QUALITIES = ['original', ...OPTIMIZED_TIERS] as const
export type DownloadQuality = (typeof QUALITIES)[number]

export async function qualityCapabilities() {
  const tools = await detectTools()
  const encoder = tools.ffmpeg.available
  return [
    { id: 'original', label: 'Original', available: true, note: 'The file exactly as stored on the Home. Check the size before downloading.' },
    ...OPTIMIZED_TIERS.map((id) => ({
      id, label: TIER_POLICY[id].label, available: encoder, maxHeight: TIER_POLICY[id].maxHeight,
      videoKbps: TIER_POLICY[id].videoKbps, audioKbps: TIER_POLICY[id].audioKbps,
      note: encoder
        ? 'Prepared on the Home as a complete, seekable MP4 before download; this can take a while for long titles.'
        : 'Unavailable: this Home has no video converter installed.',
    })),
  ]
}

/** Estimated size per tier for one title the user may see. Estimates are upper bounds from the tier caps. */
export async function estimateDownloads(db: DrizzleDB, localNodeId: string, userId: string, mediaItemId: string) {
  const [item] = await db.select({ id: mediaItems.id, library_id: mediaItems.library_id }).from(mediaItems).where(eq(mediaItems.id, mediaItemId)).limit(1)
  if (!item) return null
  const [vis] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1)
  if (vis?.role !== 'admin') {
    const [perm] = await db.select().from(libraryPermissions).where(and(eq(libraryPermissions.library_id, item.library_id), eq(libraryPermissions.user_id, userId))).limit(1)
    if (!perm?.can_view) return null
  }
  const files = await db.select().from(mediaFiles).where(and(eq(mediaFiles.media_item_id, item.id), eq(mediaFiles.node_id, localNodeId), isNull(mediaFiles.missing_at)))
  const file = files.sort((a, b) => (b.size_bytes ?? 0) - (a.size_bytes ?? 0))[0]
  if (!file) return { downloadable: false, tiers: [] as Array<{ id: string; estimatedBytes: number | null; ready: boolean; actualBytes: number | null }> }
  let size: number; try { size = statSync(file.path).size } catch { return { downloadable: false, tiers: [] } }
  const src = await sourceInfo(db, file)
  const ready = await db.select().from(downloadArtifacts).where(and(eq(downloadArtifacts.media_file_id, file.id), eq(downloadArtifacts.status, 'ready')))
  return {
    downloadable: await mayDownload(db, userId, item.library_id),
    tiers: [
      { id: 'original', estimatedBytes: size, ready: true, actualBytes: size },
      ...OPTIMIZED_TIERS.map((id) => {
        const r = ready.find((x) => x.tier === id)
        return { id, estimatedBytes: estimateTierBytes(id, src.durationSeconds, size), ready: !!r, actualBytes: r?.size_bytes ?? null }
      }),
    ],
  }
}

export type LeaseDenied =
  | 'not_found' | 'download_not_permitted' | 'federated_download_disabled' | 'file_unavailable'
  | 'quality_unavailable' | ArtifactDenied | 'too_many_leases' | 'lease_expired' | 'lease_revoked' | 'lease_not_found'

const digestCache = new Map<string, string>()
export async function sha256File(path: string): Promise<string> {
  const st = statSync(path)
  const key = `${path}:${st.size}:${st.mtimeMs}`
  const hit = digestCache.get(key); if (hit) return hit
  const h = createHash('sha256')
  await new Promise<void>((res, rej) => createReadStream(path).on('data', (c) => h.update(c)).on('end', () => res()).on('error', rej))
  const d = h.digest('hex'); digestCache.set(key, d); return d
}

/** True when this user may create/keep a durable copy of files in the library (admins: the Home owner). */
export async function mayDownload(db: DrizzleDB, userId: string, libraryId: string): Promise<boolean> {
  const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1)
  if (!u || u.disabled !== 0) return false
  if (u.role === 'admin') return true
  const [p] = await db.select().from(libraryPermissions).where(and(eq(libraryPermissions.library_id, libraryId), eq(libraryPermissions.user_id, userId))).limit(1)
  return !!p && p.can_view === true && p.can_play === true && p.can_download === true
}

export type AuthorizeResult =
  | { ok: true; lease: typeof downloadLeases.$inferSelect; subtitleFileIds: string[] }
  | { ok: false; code: LeaseDenied }
  | { ok: 'preparing'; artifact: typeof downloadArtifacts.$inferSelect }

export async function authorizeDownload(
  db: DrizzleDB, localNodeId: string,
  p: { userId: string; deviceSessionId: string; mediaItemId: string; quality: string },
  dataDir = './data',
): Promise<AuthorizeResult> {
  if (!(QUALITIES as readonly string[]).includes(p.quality)) return { ok: false, code: 'quality_unavailable' }
  const [item] = await db.select({ id: mediaItems.id, library_id: mediaItems.library_id }).from(mediaItems).where(eq(mediaItems.id, p.mediaItemId)).limit(1)
  if (!item) return { ok: false, code: 'not_found' }
  const [lib] = await db.select({ node_id: libraries.node_id }).from(libraries).where(eq(libraries.id, item.library_id)).limit(1)
  if (!lib) return { ok: false, code: 'not_found' }
  // Do not reveal the existence of items the user cannot even see: same answer as a missing item.
  const [vis] = await db.select({ role: users.role }).from(users).where(eq(users.id, p.userId)).limit(1)
  if (vis?.role !== 'admin') {
    const [perm] = await db.select().from(libraryPermissions).where(and(eq(libraryPermissions.library_id, item.library_id), eq(libraryPermissions.user_id, p.userId))).limit(1)
    if (!perm?.can_view) return { ok: false, code: 'not_found' }
  }
  if (lib.node_id !== localNodeId) return { ok: false, code: 'federated_download_disabled' }
  if (!(await mayDownload(db, p.userId, item.library_id))) return { ok: false, code: 'download_not_permitted' }

  const files = await db.select().from(mediaFiles).where(and(eq(mediaFiles.media_item_id, item.id), eq(mediaFiles.node_id, localNodeId), isNull(mediaFiles.missing_at)))
  const file = files.sort((a, b) => (b.size_bytes ?? 0) - (a.size_bytes ?? 0))[0]
  if (!file) return { ok: false, code: 'file_unavailable' }
  let size: number
  try { size = statSync(file.path).size } catch { return { ok: false, code: 'file_unavailable' } }

  // Optimized tiers: the bytes must exist as a finished artifact first. Until then the caller is told it is being prepared.
  let artifact: typeof downloadArtifacts.$inferSelect | null = null
  if (isOptimizedTier(p.quality)) {
    const r = await requestArtifact(db, dataDir, { mediaItemId: item.id, libraryId: item.library_id, file, tier: p.quality })
    if (!r.ok) return { ok: false, code: r.code }
    if (r.artifact.status === 'failed') return { ok: false, code: 'artifact_failed' }
    if (r.artifact.status !== 'ready') return { ok: 'preparing', artifact: r.artifact }
    artifact = r.artifact
    await touchArtifact(db, artifact.id)
  }

  const now = Date.now()
  // One live lease per (device, item): re-authorising refreshes it instead of piling up copies.
  const [existing] = await db.select().from(downloadLeases).where(and(eq(downloadLeases.device_session_id, p.deviceSessionId), eq(downloadLeases.media_item_id, item.id), isNull(downloadLeases.revoked_at))).limit(1)
  if (existing) {
    await db.update(downloadLeases).set({ revoked_at: now, revoked_reason: 'superseded' }).where(eq(downloadLeases.id, existing.id))
  }
  const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(downloadLeases).where(and(eq(downloadLeases.device_session_id, p.deviceSessionId), isNull(downloadLeases.revoked_at), sql`${downloadLeases.expires_at} > ${now}`))
  if (Number(n) >= MAX_ACTIVE_LEASES_PER_DEVICE) return { ok: false, code: 'too_many_leases' }

  // The lease binds to the identity of the bytes that will be served: the original file or the finished artifact.
  const sha = artifact ? artifact.sha256! : await sha256File(file.path)
  const leaseSize = artifact ? artifact.size_bytes! : size
  const lease = {
    id: crypto.randomUUID(), user_id: p.userId, device_session_id: p.deviceSessionId, media_item_id: item.id, media_file_id: file.id,
    library_id: item.library_id, quality: p.quality, size_bytes: leaseSize, sha256: sha, issued_at: now, expires_at: now + LEASE_TTL_MS,
    max_expires_at: now + LEASE_MAX_MS, renewed_at: null, last_download_at: null, revoked_at: null, revoked_reason: null,
    artifact_id: artifact ? artifact.id : null,
  }
  await db.insert(downloadLeases).values(lease)
  return { ok: true, lease, subtitleFileIds: [] }
}

/** Why a lease cannot be used right now, or null when it is good for a transfer / renewal. */
export async function leaseProblem(
  db: DrizzleDB, lease: typeof downloadLeases.$inferSelect, deviceSessionId: string, userId: string, now = Date.now(),
): Promise<LeaseDenied | null> {
  if (lease.device_session_id !== deviceSessionId || lease.user_id !== userId) return 'lease_not_found'
  if (lease.revoked_at !== null) return 'lease_revoked'
  const [dev] = await db.select({ r: deviceSessions.revoked_at, a: deviceSessions.absolute_expires_at }).from(deviceSessions).where(eq(deviceSessions.id, lease.device_session_id)).limit(1)
  if (!dev || dev.r !== null || dev.a <= now) return 'lease_revoked'
  if (lease.expires_at <= now) return 'lease_expired'
  if (!(await mayDownload(db, userId, lease.library_id))) return 'lease_revoked'
  return null
}

export async function renewLease(db: DrizzleDB, lease: typeof downloadLeases.$inferSelect, now = Date.now()) {
  // Renewal is allowed past the soft expiry (the user simply reconnected late) but never past the ceiling.
  if (lease.revoked_at !== null) return { ok: false as const, code: 'lease_revoked' as const }
  if (lease.max_expires_at <= now) return { ok: false as const, code: 'lease_expired' as const }
  const expires = Math.min(now + LEASE_TTL_MS, lease.max_expires_at)
  await db.update(downloadLeases).set({ expires_at: expires, renewed_at: now }).where(eq(downloadLeases.id, lease.id))
  return { ok: true as const, expiresAt: expires }
}

export async function revokeLeasesForDevice(db: DrizzleDB, deviceSessionId: string, reason: string) {
  await db.update(downloadLeases).set({ revoked_at: Date.now(), revoked_reason: reason }).where(and(eq(downloadLeases.device_session_id, deviceSessionId), isNull(downloadLeases.revoked_at)))
}

export function leaseView(l: typeof downloadLeases.$inferSelect, now = Date.now()) {
  const state = l.revoked_at !== null ? 'revoked' : l.expires_at <= now ? 'expired' : l.expires_at - now < 3 * DAY ? 'expiring' : 'active'
  return {
    leaseId: l.id, mediaItemId: l.media_item_id, quality: l.quality, sizeBytes: l.size_bytes, sha256: l.sha256,
    issuedAt: l.issued_at, expiresAt: l.expires_at, maxExpiresAt: l.max_expires_at, renewAfter: l.expires_at - 3 * DAY, state,
  }
}

// ── Transfer slots (bounded server load) ────────────────────────────────────────────────────────────────────────
const slots = new Map<string, number>(); let homeSlots = 0
export function acquireTransferSlot(deviceSessionId: string): (() => void) | null {
  const n = slots.get(deviceSessionId) ?? 0
  if (n >= MAX_CONCURRENT_TRANSFERS_PER_DEVICE || homeSlots >= MAX_CONCURRENT_TRANSFERS_HOME) return null
  slots.set(deviceSessionId, n + 1); homeSlots++
  let done = false
  return () => { if (done) return; done = true; const c = (slots.get(deviceSessionId) ?? 1) - 1; if (c <= 0) slots.delete(deviceSessionId); else slots.set(deviceSessionId, c); homeSlots-- }
}
