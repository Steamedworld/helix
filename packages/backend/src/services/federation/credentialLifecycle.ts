import { and, eq, lte } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { nodes, pendingRemoteRevocations } from '../../db/schema'
import { encryptApiKey, decryptApiKey } from '../integrations/encryption'
import { recordAuditEvent } from './auditEvents'
import { logger } from '../../lib/logger'
import { ROTATION_WINDOW_MS } from './relationships'

/**
 * Viewer-side credential lifecycle (Wave III phase 2): rotation and deferred revocation.
 *
 * Nothing here logs, audits or returns credential material. Every network call goes only to the
 * node's stored, previously validated base_url, with a short timeout, and never follows
 * redirects (no proxy chaining, no SSRF via redirect).
 */

const CALL_TIMEOUT_MS = 8000

type Outcome = 'ok' | 'rejected' | 'unreachable'

async function post(baseUrl: string, path: string, credential: string, method: 'POST' | 'DELETE' = 'POST'): Promise<{ outcome: Outcome; body?: unknown }> {
  try {
    const res = await fetch(`${baseUrl}/api/v1/federation${path}`, {
      method,
      headers: { Authorization: `Bearer ${credential}` },
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      redirect: 'error',
    })
    if (res.ok) return { outcome: 'ok', body: await res.json().catch(() => null) }
    if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 409) return { outcome: 'rejected' }
    return { outcome: 'unreachable' }
  } catch {
    return { outcome: 'unreachable' }
  }
}

// ─── Rotation ─────────────────────────────────────────────────────────────────

export type RotationResult =
  | { state: 'rotated' }
  | { state: 'in_progress'; reason: 'confirmation_pending' }
  | { state: 'failed'; reason: 'source_unreachable' | 'source_rejected' | 'not_rotatable' }

/**
 * Rotate the relationship credential this Home holds for a source Home.
 *
 *   1. Ask the source for a replacement (authenticated with the CURRENT credential). The current
 *      credential keeps working throughout.
 *   2. Store the replacement encrypted in `pending_token_encrypted` BEFORE using it, so a crash
 *      or lost response can always be resumed.
 *   3. Confirm with the replacement. The source then atomically retires the old credential.
 *   4. Only after confirmation does this Home switch `api_token_encrypted` (single UPDATE).
 *
 * Re-running while a replacement is pending first tries to confirm that replacement
 * (idempotent), which also recovers the case where the source activated it but the response was lost.
 */
export async function rotateCredential(db: DrizzleDB, dataDir: string, nodeId: string): Promise<RotationResult> {
  const [node] = db.select().from(nodes).where(eq(nodes.id, nodeId)).limit(1).all()
  if (!node || node.pairing_origin !== 'invite' || !node.base_url || !node.api_token_encrypted) {
    return { state: 'failed', reason: 'not_rotatable' }
  }
  const baseUrl = node.base_url
  const now = Date.now()

  const activate = (pendingEncrypted: string) => {
    db.update(nodes).set({
      api_token_encrypted: pendingEncrypted,
      pending_token_encrypted: null,
      rotation_state: null,
      rotation_started_at: null,
      status: 'unknown',
      updated_at: new Date().toISOString(),
    }).where(and(eq(nodes.id, nodeId), eq(nodes.pending_token_encrypted, pendingEncrypted))).run()
    recordAuditEvent(db, { action: 'credential_rotation_confirmed', result: 'success', reasonCode: 'rotation_confirmed', nodeId })
  }
  const fail = (reason: 'source_unreachable' | 'source_rejected'): RotationResult => {
    db.update(nodes).set({ rotation_state: 'failed', updated_at: new Date().toISOString() }).where(eq(nodes.id, nodeId)).run()
    recordAuditEvent(db, { action: 'credential_rotation_failed', result: 'error', reasonCode: reason === 'source_unreachable' ? 'rotation_unreachable' : 'rotation_rejected', nodeId })
    return { state: 'failed', reason }
  }

  // Resume: a replacement already exists and is still inside the source's window.
  if (node.pending_token_encrypted && node.rotation_started_at !== null && now - node.rotation_started_at <= ROTATION_WINDOW_MS) {
    const pending = decryptApiKey(node.pending_token_encrypted, dataDir)
    const c = await post(baseUrl, '/relationship/rotate/confirm', pending)
    if (c.outcome === 'ok') { activate(node.pending_token_encrypted); return { state: 'rotated' } }
    if (c.outcome === 'unreachable') return { state: 'in_progress', reason: 'confirmation_pending' }
    // Rejected: the proposal expired or was superseded. Drop it and start over.
  }
  db.update(nodes).set({ pending_token_encrypted: null, rotation_started_at: null }).where(eq(nodes.id, nodeId)).run()

  const current = decryptApiKey(node.api_token_encrypted, dataDir)
  const proposed = await post(baseUrl, '/relationship/rotate', current)
  if (proposed.outcome !== 'ok') return fail(proposed.outcome === 'rejected' ? 'source_rejected' : 'source_unreachable')
  const credential = (proposed.body as { data?: { credential?: unknown } } | null)?.data?.credential
  if (typeof credential !== 'string' || !/^[0-9a-f]{64}$/.test(credential)) return fail('source_rejected')

  const pendingEncrypted = encryptApiKey(credential, dataDir)
  db.update(nodes).set({
    pending_token_encrypted: pendingEncrypted,
    rotation_state: 'in_progress',
    rotation_started_at: now,
    updated_at: new Date().toISOString(),
  }).where(eq(nodes.id, nodeId)).run()
  recordAuditEvent(db, { action: 'credential_rotation_started', result: 'success', reasonCode: 'rotation_started', nodeId })

  const confirmed = await post(baseUrl, '/relationship/rotate/confirm', credential)
  if (confirmed.outcome === 'ok') { activate(pendingEncrypted); return { state: 'rotated' } }
  if (confirmed.outcome === 'rejected') {
    db.update(nodes).set({ pending_token_encrypted: null, rotation_started_at: null }).where(eq(nodes.id, nodeId)).run()
    return fail('source_rejected')
  }
  return { state: 'in_progress', reason: 'confirmation_pending' }
}

// ─── Deferred revocation ──────────────────────────────────────────────────────

/** Backoff between attempts (ms). After the last entry the revocation is abandoned and flagged. */
export const REVOCATION_BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000, 6 * 3600_000, 12 * 3600_000, 24 * 3600_000]
export const MAX_REVOCATION_ATTEMPTS = REVOCATION_BACKOFF_MS.length + 1

export type RevocationOutcome = 'confirmed' | 'pending'

/**
 * Tell a source to end the relationship this Home held. A 2xx, or a 401 (the credential is
 * already dead at the source: revoked or rotated away), both mean the credential no longer works
 * there. Anything else is NOT reported as success: the revocation is queued for bounded retry.
 */
export async function revokeAtSource(
  db: DrizzleDB, dataDir: string, input: { homeName: string; baseUrl: string; credentialEncrypted: string },
): Promise<RevocationOutcome> {
  const credential = decryptApiKey(input.credentialEncrypted, dataDir)
  const r = await post(input.baseUrl, '/relationship', credential, 'DELETE')
  if (r.outcome === 'ok' || r.outcome === 'rejected') {
    recordAuditEvent(db, { action: 'remote_revocation_confirmed', result: 'success', reasonCode: 'revocation_confirmed' })
    return 'confirmed'
  }
  const now = Date.now()
  db.insert(pendingRemoteRevocations).values({
    id: crypto.randomUUID(), home_name: input.homeName.slice(0, 80), base_url: input.baseUrl,
    credential_encrypted: input.credentialEncrypted, state: 'pending', attempts: 1,
    next_attempt_at: now + REVOCATION_BACKOFF_MS[0], last_error_code: 'source_unreachable', created_at: now, updated_at: now,
  }).run()
  recordAuditEvent(db, { action: 'remote_revocation_pending', result: 'skipped', reasonCode: 'revocation_unreachable' })
  return 'pending'
}

/** Retry one queued revocation now. Returns its resulting state. */
export async function retryRevocation(db: DrizzleDB, dataDir: string, id: string): Promise<'confirmed' | 'pending' | 'abandoned' | 'missing'> {
  const [row] = db.select().from(pendingRemoteRevocations).where(eq(pendingRemoteRevocations.id, id)).limit(1).all()
  if (!row) return 'missing'
  if (row.state === 'confirmed') return 'confirmed'
  if (!row.credential_encrypted) return row.state
  const credential = decryptApiKey(row.credential_encrypted, dataDir)
  const r = await post(row.base_url, '/relationship', credential, 'DELETE')
  const now = Date.now()
  if (r.outcome === 'ok' || r.outcome === 'rejected') {
    db.update(pendingRemoteRevocations).set({ state: 'confirmed', credential_encrypted: null, last_error_code: null, updated_at: now }).where(eq(pendingRemoteRevocations.id, id)).run()
    recordAuditEvent(db, { action: 'remote_revocation_confirmed', result: 'success', reasonCode: 'revocation_confirmed' })
    return 'confirmed'
  }
  const attempts = row.attempts + 1
  if (attempts >= MAX_REVOCATION_ATTEMPTS) {
    // Give up retrying, keep the row (credential wiped) so the operator still sees it was never confirmed.
    db.update(pendingRemoteRevocations).set({ state: 'abandoned', credential_encrypted: null, attempts, last_error_code: 'source_unreachable', updated_at: now }).where(eq(pendingRemoteRevocations.id, id)).run()
    recordAuditEvent(db, { action: 'remote_revocation_abandoned', result: 'error', reasonCode: 'revocation_gave_up' })
    return 'abandoned'
  }
  db.update(pendingRemoteRevocations).set({
    attempts, next_attempt_at: now + REVOCATION_BACKOFF_MS[Math.min(attempts - 1, REVOCATION_BACKOFF_MS.length - 1)], last_error_code: 'source_unreachable', updated_at: now,
  }).where(eq(pendingRemoteRevocations.id, id)).run()
  return 'pending'
}

/** Worker tick: retry every due queued revocation (bounded batch). */
export async function processDueRevocations(db: DrizzleDB, dataDir: string, now = Date.now()): Promise<number> {
  const due = db.select({ id: pendingRemoteRevocations.id }).from(pendingRemoteRevocations)
    .where(and(eq(pendingRemoteRevocations.state, 'pending'), lte(pendingRemoteRevocations.next_attempt_at, now)))
    .limit(20).all()
  for (const d of due) {
    try { await retryRevocation(db, dataDir, d.id) } catch { logger.warn({ revocationId: d.id }, '[credentialLifecycle] revocation retry failed') }
  }
  return due.length
}

/** Resume rotations that were interrupted after the replacement was stored (inside the window). */
export async function resumeInterruptedRotations(db: DrizzleDB, dataDir: string, now = Date.now()): Promise<number> {
  const rows = db.select({ id: nodes.id, started: nodes.rotation_started_at }).from(nodes)
    .where(and(eq(nodes.rotation_state, 'in_progress'), eq(nodes.pairing_origin, 'invite'))).limit(20).all()
  let n = 0
  for (const r of rows) {
    if (r.started === null || now - r.started > ROTATION_WINDOW_MS) {
      // The source discarded its proposal; the old credential is still in force. Surface it as failed.
      db.update(nodes).set({ rotation_state: 'failed', pending_token_encrypted: null, rotation_started_at: null }).where(eq(nodes.id, r.id)).run()
      recordAuditEvent(db, { action: 'credential_rotation_failed', result: 'error', reasonCode: 'rotation_unreachable', nodeId: r.id })
      continue
    }
    try { await rotateCredential(db, dataDir, r.id); n++ } catch { logger.warn({ nodeId: r.id }, '[credentialLifecycle] rotation resume failed') }
  }
  return n
}

export function createRemoteRevocationWorker(db: DrizzleDB, opts: { intervalMs: number; dataDir: string }) {
  let timer: ReturnType<typeof setInterval> | null = null
  let running: Promise<number> | null = null
  return {
    start() {
      if (timer) return
      timer = setInterval(() => {
        if (running) return
        running = processDueRevocations(db, opts.dataDir).then(async (n) => n + await resumeInterruptedRotations(db, opts.dataDir)).finally(() => { running = null })
      }, opts.intervalMs)
      timer.unref?.()
    },
    async stop() {
      if (timer) clearInterval(timer)
      timer = null
      if (running) await running.catch(() => undefined)
    },
  }
}
