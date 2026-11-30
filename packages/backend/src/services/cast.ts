/**
 * Helix Cast — local-first handoff (Wave V Phase 4).
 *
 * A *controller* device (e.g. the member's phone) hands a title and place to a *receiver* (the member's own Helix TV
 * app) over the Home. The receiver then plays it with ITS OWN device session and permissions: nothing is proxied
 * through the controller, no credential is ever sent to the receiver, and no media bytes or URLs are exchanged here.
 *  - Receivers must opt in (the TV user), only `android_tv` device sessions may be receivers, and only the same member's
 *    controllers can see/use them. Another member's or another Home's device never appears.
 *  - A handoff is short-lived (2 min to be picked up), single receiver, single use; a newer handoff supersedes it.
 *  - Playback starts only after the receiver accepts (on-screen confirmation) unless the TV owner enabled auto-accept on that TV.
 *  - Revoking either device session ends the handoff immediately.
 */
import { and, eq, gt, inArray, isNull, ne } from 'drizzle-orm'
import { castHandoffs, deviceSessions, mediaItems } from '../db/schema'
import type { DrizzleDB } from '../db/client'

export const HANDOFF_PICKUP_MS = 2 * 60 * 1000
export const RECEIVER_FRESH_MS = 20 * 1000
export const ACTIVE_STATES = ['pending', 'accepted', 'playing', 'paused'] as const
export const COMMANDS = ['play', 'pause', 'seek', 'stop'] as const
export type CastCommand = (typeof COMMANDS)[number]

type Handoff = typeof castHandoffs.$inferSelect

async function liveSession(db: DrizzleDB, id: string, now = Date.now()) {
  const [s] = await db.select().from(deviceSessions).where(eq(deviceSessions.id, id)).limit(1)
  return s && s.revoked_at === null && s.absolute_expires_at > now ? s : null
}

export async function setReceiver(db: DrizzleDB, sessionId: string, enabled: boolean, autoAccept: boolean) {
  const s = await liveSession(db, sessionId)
  if (!s) return { ok: false as const, code: 'session_ended' }
  if (s.platform !== 'android_tv') return { ok: false as const, code: 'receiver_not_supported' }
  await db.update(deviceSessions).set({ cast_receiver: enabled ? 1 : 0, cast_auto_accept: enabled && autoAccept ? 1 : 0, cast_seen_at: enabled ? Date.now() : null }).where(eq(deviceSessions.id, sessionId))
  return { ok: true as const }
}

export async function listReceivers(db: DrizzleDB, userId: string, exceptSessionId: string, now = Date.now()) {
  const rows = await db.select().from(deviceSessions).where(and(eq(deviceSessions.user_id, userId), eq(deviceSessions.cast_receiver, 1), isNull(deviceSessions.revoked_at), ne(deviceSessions.id, exceptSessionId)))
  return rows.filter((r) => r.absolute_expires_at > now && (r.cast_seen_at ?? 0) > now - RECEIVER_FRESH_MS)
    .map((r) => ({ id: r.id, name: r.device_name, platform: r.platform, autoAccept: r.cast_auto_accept === 1 }))
}

export function handoffView(h: Handoff, now = Date.now()) {
  const live = (ACTIVE_STATES as readonly string[]).includes(h.state)
  return {
    id: h.id, mediaItemId: h.media_item_id, state: live && h.state === 'pending' && h.expires_at <= now ? 'expired' : h.state,
    startSeconds: h.start_seconds, audioLanguage: h.audio_language, subtitleLanguage: h.subtitle_language,
    positionSeconds: h.position_seconds, durationSeconds: h.duration_seconds, expiresAt: h.expires_at,
    command: h.command_seq > 0 ? { seq: h.command_seq, type: h.command_type, value: h.command_value } : null,
  }
}

/** Both ends must still be live device sessions of the member, otherwise the handoff is ended. */
export async function ensureLive(db: DrizzleDB, h: Handoff, now = Date.now()): Promise<Handoff> {
  if (!(ACTIVE_STATES as readonly string[]).includes(h.state)) return h
  const [c, r] = await Promise.all([liveSession(db, h.controller_session_id, now), liveSession(db, h.receiver_session_id, now)])
  const expired = h.state === 'pending' && h.expires_at <= now
  if (c && r && !expired) return h
  const state = expired ? 'expired' : 'cancelled'
  await db.update(castHandoffs).set({ state, updated_at: now }).where(eq(castHandoffs.id, h.id))
  return { ...h, state }
}

export async function createHandoff(db: DrizzleDB, p: {
  userId: string; controllerSessionId: string; receiverSessionId: string; mediaItemId: string
  startSeconds: number; audioLanguage?: string | null; subtitleLanguage?: string | null
}, now = Date.now()): Promise<{ ok: true; handoff: Handoff } | { ok: false; code: string }> {
  const rcv = await liveSession(db, p.receiverSessionId, now)
  // Same answer for "no such device", "someone else's device" and "not a receiver": nothing is revealed.
  if (!rcv || rcv.user_id !== p.userId || rcv.cast_receiver !== 1 || rcv.id === p.controllerSessionId) return { ok: false, code: 'receiver_not_found' }
  if ((rcv.cast_seen_at ?? 0) <= now - RECEIVER_FRESH_MS) return { ok: false, code: 'receiver_unavailable' }
  const [item] = await db.select({ id: mediaItems.id }).from(mediaItems).where(eq(mediaItems.id, p.mediaItemId)).limit(1)
  if (!item) return { ok: false, code: 'not_found' }
  await db.update(castHandoffs).set({ state: 'cancelled', updated_at: now })
    .where(and(eq(castHandoffs.receiver_session_id, rcv.id), inArray(castHandoffs.state, [...ACTIVE_STATES])))
  const h: Handoff = {
    id: crypto.randomUUID(), user_id: p.userId, controller_session_id: p.controllerSessionId, receiver_session_id: rcv.id,
    media_item_id: p.mediaItemId, state: 'pending', start_seconds: Math.max(0, p.startSeconds), audio_language: p.audioLanguage ?? null,
    subtitle_language: p.subtitleLanguage ?? null, position_seconds: null, duration_seconds: null, command_seq: 0, command_type: null, command_value: null,
    created_at: now, expires_at: now + HANDOFF_PICKUP_MS, updated_at: now,
  }
  await db.insert(castHandoffs).values(h)
  return { ok: true, handoff: h }
}

export async function pendingFor(db: DrizzleDB, receiverSessionId: string, now = Date.now()) {
  await db.update(deviceSessions).set({ cast_seen_at: now }).where(and(eq(deviceSessions.id, receiverSessionId), eq(deviceSessions.cast_receiver, 1)))
  const rows = await db.select().from(castHandoffs).where(and(eq(castHandoffs.receiver_session_id, receiverSessionId), eq(castHandoffs.state, 'pending'), gt(castHandoffs.expires_at, now)))
  const out = []
  for (const h of rows) {
    const live = await ensureLive(db, h, now); if (live.state !== 'pending') continue
    const [it] = await db.select({ title: mediaItems.title }).from(mediaItems).where(eq(mediaItems.id, h.media_item_id)).limit(1)
    const [c] = await db.select({ name: deviceSessions.device_name }).from(deviceSessions).where(eq(deviceSessions.id, h.controller_session_id)).limit(1)
    out.push({ ...handoffView(h, now), title: it?.title ?? '', controllerName: c?.name ?? 'a device' })
  }
  return out
}
