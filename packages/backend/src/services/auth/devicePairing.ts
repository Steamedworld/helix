/**
 * Device pairing (Wave IV, Phase 4): lets an input-poor device (a TV) obtain its OWN native device session
 * after a signed-in household member explicitly approves a short-lived code. No cloud service is involved.
 *
 *  - The TV asks for a code (public, throttled) and keeps a private poll secret.
 *  - A signed-in member enters the code on another device and approves or denies it.
 *  - The TV polls with its secret; on approval it receives a normal device session exactly once.
 * Codes expire in 10 minutes, are single-use, and are stored hashed. Approval grants the TV that member's
 * access only — never admin powers beyond the member's own role, never invitation/federation credentials.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto'
import { and, eq, gt, lt, or, sql } from 'drizzle-orm'
import { devicePairings } from '../../db/schema'
import type { DrizzleDB } from '../../db/client'
import { createDeviceSession, sanitizeDeviceName, normalizePlatform, type IssuedTokens } from './deviceSessions'

export const PAIRING_TTL_MS = 10 * 60 * 1000
export const MAX_PENDING = 200
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789' // no 0/O/1/I/L
const POLL_PREFIX = 'hxp_'

const sha = (s: string) => createHash('sha256').update(s).digest('hex')

export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const c = raw.toUpperCase().replace(/[\s-]/g, '')
  return c.length === 8 && [...c].every((ch) => ALPHABET.includes(ch)) ? c : null
}
export const formatCode = (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`

function newCode(): string { let s = ''; for (let i = 0; i < 8; i++) s += ALPHABET[randomInt(ALPHABET.length)]; return s }

export async function startPairing(db: DrizzleDB, name: unknown, platform: unknown): Promise<
  { ok: true; pairingId: string; code: string; pollToken: string; expiresAt: number } | { ok: false; reason: 'busy' }> {
  const now = Date.now()
  await db.delete(devicePairings).where(or(lt(devicePairings.expires_at, now - 60_000), eq(devicePairings.status, 'consumed')))
  const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(devicePairings).where(and(eq(devicePairings.status, 'pending'), gt(devicePairings.expires_at, now)))
  if (n >= MAX_PENDING) return { ok: false, reason: 'busy' }
  const pollToken = POLL_PREFIX + randomBytes(32).toString('base64url')
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCode(); const id = crypto.randomUUID()
    try {
      await db.insert(devicePairings).values({
        id, code_hash: sha(code), poll_hash: sha(pollToken), device_name: sanitizeDeviceName(name), platform: normalizePlatform(platform) === 'other' ? 'android_tv' : normalizePlatform(platform),
        status: 'pending', user_id: null, created_at: now, expires_at: now + PAIRING_TTL_MS, decided_at: null, consumed_at: null,
      })
      return { ok: true, pairingId: id, code, pollToken, expiresAt: now + PAIRING_TTL_MS }
    } catch { /* code collision: try another */ }
  }
  return { ok: false, reason: 'busy' }
}

async function findPending(db: DrizzleDB, code: string) {
  const [row] = await db.select().from(devicePairings).where(eq(devicePairings.code_hash, sha(code))).limit(1)
  if (!row || row.status !== 'pending' || row.expires_at <= Date.now()) return null
  return row
}

export async function lookupPairing(db: DrizzleDB, code: string) {
  const row = await findPending(db, code)
  return row ? { deviceName: row.device_name, platform: row.platform, expiresAt: row.expires_at } : null
}

export async function decidePairing(db: DrizzleDB, code: string, userId: string, approve: boolean): Promise<boolean> {
  const row = await findPending(db, code)
  if (!row) return false
  // Compare-and-swap: only a still-pending row can be decided, exactly once.
  const res = await db.update(devicePairings)
    .set({ status: approve ? 'approved' : 'denied', user_id: approve ? userId : null, decided_at: Date.now() })
    .where(and(eq(devicePairings.id, row.id), eq(devicePairings.status, 'pending')))
  return (res as unknown as { changes?: number }).changes !== 0
}

export type PollResult =
  | { state: 'pending' } | { state: 'denied' } | { state: 'expired' } | { state: 'unknown' }
  | { state: 'approved'; userId: string; tokens: IssuedTokens }

export async function pollPairing(db: DrizzleDB, pairingId: unknown, pollToken: unknown, userOk: (id: string) => Promise<boolean>): Promise<PollResult> {
  if (typeof pairingId !== 'string' || typeof pollToken !== 'string' || pollToken.length > 128) return { state: 'unknown' }
  const [row] = await db.select().from(devicePairings).where(eq(devicePairings.id, pairingId)).limit(1)
  const want = Buffer.from(row?.poll_hash ?? sha('x'), 'hex'); const got = Buffer.from(sha(pollToken), 'hex')
  if (!row || want.length !== got.length || !timingSafeEqual(want, got)) return { state: 'unknown' }
  if (row.status === 'consumed') return { state: 'unknown' } // already delivered once
  if (row.status === 'denied') return { state: 'denied' }
  if (row.expires_at <= Date.now() && row.status === 'pending') return { state: 'expired' }
  if (row.status !== 'approved' || !row.user_id) return { state: 'pending' }
  if (!(await userOk(row.user_id))) return { state: 'denied' }
  // Single-use: exactly one poller wins the transition and receives tokens.
  const res = await db.update(devicePairings).set({ status: 'consumed', consumed_at: Date.now() })
    .where(and(eq(devicePairings.id, row.id), eq(devicePairings.status, 'approved')))
  if ((res as unknown as { changes?: number }).changes === 0) return { state: 'unknown' }
  const tokens = await createDeviceSession(db, row.user_id, row.device_name, row.platform)
  return { state: 'approved', userId: row.user_id, tokens }
}
