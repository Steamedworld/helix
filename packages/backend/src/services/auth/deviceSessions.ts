/**
 * Native device sessions (Wave IV).
 *
 * A device session is a user-scoped, individually revocable credential pair for a native client:
 *   - access token  (`hxa_…`, 15 min)      sent as `Authorization: Bearer`
 *   - refresh token (`hxr_…`, 30 days)     single use; rotated on every refresh
 * Both are 256-bit random values; only their SHA-256 hashes are stored. Refresh replay (presenting a
 * refresh token that has already been rotated) revokes the whole device session.
 * These credentials are unrelated to Trusted Home federation credentials, invitation tokens,
 * signed stream tokens and viewer identity hashes.
 */
import { createHash, randomBytes } from 'crypto'
import { and, eq, isNull, lt, or } from 'drizzle-orm'
import { deviceSessions, sessions } from '../../db/schema'
import type { DrizzleDB } from '../../db/client'

export const ACCESS_PREFIX = 'hxa_'
export const REFRESH_PREFIX = 'hxr_'
export const ACCESS_TTL_MS = 15 * 60 * 1000
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const ABSOLUTE_TTL_MS = 90 * 24 * 60 * 60 * 1000
const LAST_SEEN_THROTTLE_MS = 60 * 1000

export const DEVICE_PLATFORMS = ['android_phone', 'android_tablet', 'android_tv', 'desktop', 'other'] as const
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number]

export type RevokeReason = 'logout' | 'admin' | 'user' | 'refresh_replay' | 'password_changed' | 'expired'

const hash = (v: string) => createHash('sha256').update(v).digest('hex')
const mint = (prefix: string, bytes: number) => prefix + randomBytes(bytes).toString('base64url')

export interface IssuedTokens {
  deviceSessionId: string
  accessToken: string
  accessExpiresAt: number
  refreshToken: string
  refreshExpiresAt: number
}

export function sanitizeDeviceName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw : ''
  // Printable characters only, collapsed whitespace, bounded length. Never trust client text for display.
  const cleaned = s.replace(/[^\p{L}\p{N} ._'()-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 64)
  return cleaned || 'Unnamed device'
}

export function normalizePlatform(raw: unknown): DevicePlatform {
  return (DEVICE_PLATFORMS as readonly string[]).includes(raw as string) ? (raw as DevicePlatform) : 'other'
}

export async function createDeviceSession(
  db: DrizzleDB, userId: string, name: unknown, platform: unknown,
): Promise<IssuedTokens> {
  const now = Date.now()
  const id = crypto.randomUUID()
  const accessToken = mint(ACCESS_PREFIX, 32)
  const refreshToken = mint(REFRESH_PREFIX, 48)
  const accessExpiresAt = now + ACCESS_TTL_MS
  const refreshExpiresAt = now + REFRESH_TTL_MS
  await db.insert(deviceSessions).values({
    id, user_id: userId, device_name: sanitizeDeviceName(name), platform: normalizePlatform(platform),
    access_hash: hash(accessToken), access_expires_at: accessExpiresAt,
    refresh_hash: hash(refreshToken), prev_refresh_hash: null, refresh_expires_at: refreshExpiresAt,
    absolute_expires_at: now + ABSOLUTE_TTL_MS, created_at: now, last_seen_at: now,
    last_refreshed_at: null, revoked_at: null, revoked_reason: null,
  })
  return { deviceSessionId: id, accessToken, accessExpiresAt, refreshToken, refreshExpiresAt }
}

/** Resolve a bearer access token. Returns null for anything that is not a live native access token. */
export async function validateAccessToken(
  db: DrizzleDB, token: string,
): Promise<{ userId: string; deviceSessionId: string } | null> {
  if (!token.startsWith(ACCESS_PREFIX) || token.length > 128) return null
  const now = Date.now()
  const [row] = await db.select().from(deviceSessions).where(eq(deviceSessions.access_hash, hash(token))).limit(1)
  if (!row || row.revoked_at !== null) return null
  if (row.access_expires_at <= now || row.absolute_expires_at <= now) return null
  if (now - row.last_seen_at > LAST_SEEN_THROTTLE_MS) {
    await db.update(deviceSessions).set({ last_seen_at: now }).where(eq(deviceSessions.id, row.id))
  }
  return { userId: row.user_id, deviceSessionId: row.id }
}

export type RefreshResult =
  | { ok: true; tokens: IssuedTokens; userId: string }
  | { ok: false; reason: 'invalid' | 'expired' | 'replayed' }

export async function refreshDeviceSession(db: DrizzleDB, refreshToken: string): Promise<RefreshResult> {
  if (!refreshToken.startsWith(REFRESH_PREFIX) || refreshToken.length > 160) return { ok: false, reason: 'invalid' }
  const now = Date.now()
  const h = hash(refreshToken)

  // Replay: this token was already rotated away. The legitimate holder has a newer one, so treat the
  // old one as stolen and kill the session.
  const [replayed] = await db.select().from(deviceSessions).where(eq(deviceSessions.prev_refresh_hash, h)).limit(1)
  if (replayed) {
    if (replayed.revoked_at === null) {
      await db.update(deviceSessions).set({ revoked_at: now, revoked_reason: 'refresh_replay' })
        .where(eq(deviceSessions.id, replayed.id))
    }
    return { ok: false, reason: 'replayed' }
  }

  const [row] = await db.select().from(deviceSessions).where(eq(deviceSessions.refresh_hash, h)).limit(1)
  if (!row || row.revoked_at !== null) return { ok: false, reason: 'invalid' }
  if (row.refresh_expires_at <= now || row.absolute_expires_at <= now) return { ok: false, reason: 'expired' }

  const accessToken = mint(ACCESS_PREFIX, 32)
  const newRefresh = mint(REFRESH_PREFIX, 48)
  const refreshExpiresAt = Math.min(now + REFRESH_TTL_MS, row.absolute_expires_at)
  // Compare-and-swap on the presented hash: two concurrent refreshes cannot both succeed.
  const updated = await db.update(deviceSessions).set({
    access_hash: hash(accessToken), access_expires_at: now + ACCESS_TTL_MS,
    refresh_hash: hash(newRefresh), prev_refresh_hash: h, refresh_expires_at: refreshExpiresAt,
    last_refreshed_at: now, last_seen_at: now,
  }).where(and(eq(deviceSessions.id, row.id), eq(deviceSessions.refresh_hash, h), isNull(deviceSessions.revoked_at)))
    .returning({ id: deviceSessions.id })
  if (updated.length !== 1) return { ok: false, reason: 'replayed' }
  return {
    ok: true, userId: row.user_id,
    tokens: { deviceSessionId: row.id, accessToken, accessExpiresAt: now + ACCESS_TTL_MS, refreshToken: newRefresh, refreshExpiresAt },
  }
}

export async function revokeDeviceSession(db: DrizzleDB, id: string, reason: RevokeReason): Promise<boolean> {
  const res = await db.update(deviceSessions).set({ revoked_at: Date.now(), revoked_reason: reason })
    .where(and(eq(deviceSessions.id, id), isNull(deviceSessions.revoked_at))).returning({ id: deviceSessions.id })
  return res.length > 0
}

export async function revokeAllDeviceSessionsForUser(db: DrizzleDB, userId: string, reason: RevokeReason) {
  await db.update(deviceSessions).set({ revoked_at: Date.now(), revoked_reason: reason })
    .where(and(eq(deviceSessions.user_id, userId), isNull(deviceSessions.revoked_at)))
}

export interface DeviceSessionView {
  id: string
  userId: string
  deviceName: string
  platform: string
  createdAt: number
  lastSeenAt: number
  expiresAt: number
  current: boolean
}

/** Safe projection: never includes token hashes or any credential material. */
export async function listDeviceSessions(
  db: DrizzleDB, opts: { userId?: string; currentId?: string },
): Promise<DeviceSessionView[]> {
  const now = Date.now()
  const live = and(isNull(deviceSessions.revoked_at))
  const rows = await db.select().from(deviceSessions)
    .where(opts.userId ? and(live, eq(deviceSessions.user_id, opts.userId)) : live)
  return rows.filter((r) => r.absolute_expires_at > now && r.refresh_expires_at > now)
    .sort((a, b) => b.last_seen_at - a.last_seen_at)
    .map((r) => ({
      id: r.id, userId: r.user_id, deviceName: r.device_name, platform: r.platform,
      createdAt: r.created_at, lastSeenAt: r.last_seen_at,
      expiresAt: Math.min(r.refresh_expires_at, r.absolute_expires_at), current: r.id === opts.currentId,
    }))
}

export async function getDeviceSession(db: DrizzleDB, id: string) {
  const [row] = await db.select().from(deviceSessions).where(eq(deviceSessions.id, id)).limit(1)
  return row ?? null
}

export async function pruneDeviceSessions(db: DrizzleDB, olderThanMs = 30 * 24 * 60 * 60 * 1000) {
  const cutoff = Date.now() - olderThanMs
  await db.delete(deviceSessions).where(or(lt(deviceSessions.absolute_expires_at, cutoff), lt(deviceSessions.revoked_at, cutoff)))
}

/**
 * True while the session a stream token was issued to is still live. Checked on every stream request, so
 * revoking a device (or logging a web session out) denies *new* requests with previously issued URLs at once.
 * Bytes already delivered cannot be recalled.
 */
export async function isStreamBindingLive(db: DrizzleDB, binding: { kind: 'd' | 'w'; id: string }): Promise<boolean> {
  const now = Date.now()
  if (binding.kind === 'd') {
    const [row] = await db.select({ r: deviceSessions.revoked_at, a: deviceSessions.absolute_expires_at })
      .from(deviceSessions).where(eq(deviceSessions.id, binding.id)).limit(1)
    return !!row && row.r === null && row.a > now
  }
  const [row] = await db.select({ r: sessions.revoked_at, e: sessions.expires_at })
    .from(sessions).where(eq(sessions.id, binding.id)).limit(1)
  return !!row && row.r === null && row.e >= now
}
