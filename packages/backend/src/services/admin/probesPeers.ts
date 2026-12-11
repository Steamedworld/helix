import { sql } from 'drizzle-orm'
import { PROBE_BOUNDS, failed, getState, result, setState, type ProbeDef } from './probeKit'
import { redactDiagnostic, safeText } from './text'
import { conversionDiagnostics } from '../playback/transcodeSessions'
import { DEFAULT_CLIENT_PROFILE } from '../playback/decision'
import type { FactValue } from './types'

type Row = Record<string, FactValue>
const HOUR = 3_600_000, DAY = 86_400_000
const iso = (ms: number | null | undefined): string | null => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : null)
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/**
 * Trusted Home diagnostics from evidence Helix already records: the peer's own row (last sync, classified error, credential
 * lifecycle), the progress outbox, undelivered revocations, sharing grants, tombstones and the audit trail. It reads only.
 * Nothing here contacts a peer, and no cause is inferred beyond what a record says.
 */
export const peersProbe: ProbeDef = {
  id: 'peers', heavy: false,
  run(ctx) {
    try {
      const now = ctx.now().getTime()
      const nodes = ctx.db.all<{
        id: string; name: string; status: string; last_seen_at: number | null; last_sync_at: number | null; last_sync_attempt_at: string | null; last_sync_error_at: string | null
        last_sync_error_code: string | null; last_sync_error_message: string | null; last_sync_mode: string | null; last_sync_fallback_reason: string | null
        last_playback_issue_at: string | null; last_playback_issue_mode: string | null; last_playback_issue_code: string | null; last_playback_issue_message: string | null
        relationship_revoked_at: number | null; credential_issued_at: number | null; credential_confirmed_at: number | null; credential_rotated_at: number | null
        rotation_state: string | null; rotation_started_at: number | null; pending_credential_expires_at: number | null; progress_sync_enabled: number; created_at: string
      }>(sql`SELECT id, name, status, last_seen_at, last_sync_at, last_sync_attempt_at, last_sync_error_at, last_sync_error_code, last_sync_error_message, last_sync_mode, last_sync_fallback_reason,
          last_playback_issue_at, last_playback_issue_mode, last_playback_issue_code, last_playback_issue_message, relationship_revoked_at, credential_issued_at, credential_confirmed_at,
          credential_rotated_at, rotation_state, rotation_started_at, pending_credential_expires_at, progress_sync_enabled, created_at
        FROM nodes WHERE kind = 'remote' ORDER BY name, id LIMIT 50`)
      const out: Row[] = []
      for (const n of nodes) {
        const ob = ctx.db.all<{ status: string; c: number; oldest: string | null; last_error: string | null }>(sql`SELECT status, count(*) AS c, min(created_at) AS oldest, max(last_error_code) AS last_error FROM federated_progress_outbox WHERE node_id = ${n.id} GROUP BY status`)
        const obBy = Object.fromEntries(ob.map((r) => [r.status, r.c]))
        const oldestPending = ob.filter((r) => r.status === 'pending' || r.status === 'failed' || r.status === 'in_progress').map((r) => r.oldest).filter((x): x is string => !!x).sort()[0] ?? null
        const grants = ctx.db.get<{ n: number; play: number | null; changed: number | null }>(sql`SELECT count(*) AS n, sum(can_play) AS play, max(updated_at) AS changed FROM peer_library_grants WHERE node_id = ${n.id}`)
        const tomb = ctx.db.get<{ n: number; oldest: string | null }>(sql`SELECT count(*) AS n, min(deleted_at) AS oldest FROM catalog_tombstones WHERE node_id = ${n.id}`)
        const aud = ctx.db.all<{ action: string; c: number }>(sql`SELECT action, count(*) AS c FROM trusted_home_audit_events WHERE node_id = ${n.id} AND occurred_at >= ${new Date(now - DAY).toISOString()} AND result IN ('denied', 'error') GROUP BY action`)
        const rot = ctx.db.get<{ c: number }>(sql`SELECT count(*) AS c FROM trusted_home_audit_events WHERE node_id = ${n.id} AND action = 'credential_rotation_failed' AND occurred_at >= ${new Date(now - 7 * DAY).toISOString()}`)
        out.push({
          id: n.id, label: safeText(n.name, 80), createdAt: n.created_at, status: n.status, lastSeenAt: iso(n.last_seen_at), lastSyncAt: iso(n.last_sync_at), lastAttemptAt: n.last_sync_attempt_at, lastErrorAt: n.last_sync_error_at,
          errorCode: n.last_sync_error_code, errorMessage: n.last_sync_error_message ? redactDiagnostic(n.last_sync_error_message, 120) : null, syncMode: n.last_sync_mode, fallbackReason: n.last_sync_fallback_reason ? safeText(n.last_sync_fallback_reason, 60) : null,
          revokedAt: iso(n.relationship_revoked_at), credentialIssuedAt: iso(n.credential_issued_at), credentialConfirmedAt: iso(n.credential_confirmed_at), credentialRotatedAt: iso(n.credential_rotated_at),
          rotationState: n.rotation_state, rotationStartedAt: iso(n.rotation_started_at), pendingCredentialExpiresAt: iso(n.pending_credential_expires_at), progressSync: n.progress_sync_enabled === 1,
          outboxPending: num(obBy.pending) + num(obBy.in_progress), outboxFailed: num(obBy.failed), outboxAbandoned: num(obBy.abandoned), outboxOldestAt: oldestPending, outboxLastError: ob.map((r) => r.last_error).find(Boolean) ?? null,
          grantedLibraries: grants?.n ?? 0, grantsCanPlay: grants?.play ?? 0, grantsChangedAt: iso(grants?.changed ?? null),
          tombstones: tomb?.n ?? 0, tombstoneOldestAt: tomb?.oldest ?? null,
          denied24h: aud.reduce((a, r) => a + r.c, 0), rotationFailures7d: rot?.c ?? 0,
          playbackIssueAt: n.last_playback_issue_at, playbackIssueMode: n.last_playback_issue_mode, playbackIssueCode: n.last_playback_issue_code, playbackIssueMessage: n.last_playback_issue_message ? redactDiagnostic(n.last_playback_issue_message, 120) : null,
        })
      }
      const rev = ctx.db.get<{ n: number; oldest: number | null; attempts: number | null; last_error: string | null }>(sql`SELECT count(*) AS n, min(created_at) AS oldest, max(attempts) AS attempts, max(last_error_code) AS last_error FROM pending_remote_revocations WHERE state = 'pending'`)
      // Local clock sanity: records dated in the future can only come from a clock that was wrong or stepped back. Nothing about a peer's clock is known.
      const lim = new Date(now + 10 * 60_000)
      const fut = (q: number | null) => q ?? 0
      const futureAudit = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM trusted_home_audit_events WHERE occurred_at > ${lim.toISOString()}`)?.n
      const futureSessions = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM sessions WHERE last_seen_at > ${lim.getTime()}`)?.n
      const futureSyncs = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM nodes WHERE last_sync_at > ${lim.getTime()} OR last_seen_at > ${lim.getTime()}`)?.n
      return result(ctx, 'peers', 'ok', {
        peers: out as never,
        revocations: { pending: rev?.n ?? 0, oldestAt: iso(rev?.oldest ?? null), maxAttempts: rev?.attempts ?? 0, lastErrorCode: rev?.last_error ?? null },
        clock: { futureRecords: fut(futureAudit ?? 0) + fut(futureSessions ?? 0) + fut(futureSyncs ?? 0), futureAudit: futureAudit ?? 0, futureSessions: futureSessions ?? 0, futureSyncs: futureSyncs ?? 0 },
      }, out.length >= PROBE_BOUNDS.maxRows ? { truncated: true } : {})
    } catch (e) { return failed(ctx, 'peers', e) }
  },
}

// ---- playback ---------------------------------------------------------------------------------------------------------

const CENSUS_TTL = 6 * HOUR
interface Census { at: string; versions: number; direct: number; convert: number; unknown: number; video: Record<string, number>; files: number; notProbed: number; probeFailed: number }

function census(ctx: Parameters<ProbeDef['run']>[0]): Census {
  const prev = getState<Census>(ctx.db, 'playback_census')
  const now = ctx.now()
  if (prev && now.getTime() - Date.parse(prev.at) < CENSUS_TTL) return prev
  const prof = DEFAULT_CLIENT_PROFILE
  const rows = ctx.db.all<{ v: string | null; a: string | null; c: string | null; n: number }>(sql`SELECT lower(video_codec) AS v, lower(audio_codec) AS a, lower(container) AS c, count(*) AS n FROM media_versions GROUP BY lower(video_codec), lower(audio_codec), lower(container) LIMIT 2000`)
  const c: Census = { at: now.toISOString(), versions: 0, direct: 0, convert: 0, unknown: 0, video: {}, files: 0, notProbed: 0, probeFailed: 0 }
  for (const r of rows) {
    c.versions += r.n
    if (r.v) c.video[r.v] = (c.video[r.v] ?? 0) + r.n
    if (!r.v || !r.a || !r.c) { c.unknown += r.n; continue }
    const container = r.c.split(',').map((s) => s.trim())
    const direct = prof.videoCodecs.includes(r.v) && prof.audioCodecs.includes(r.a) && container.some((x) => prof.containers.includes(x) || (x === 'mov' && prof.containers.includes('mp4')))
    if (direct) c.direct += r.n; else c.convert += r.n
  }
  const f = ctx.db.get<{ n: number; np: number | null; pf: number | null }>(sql`SELECT count(*) AS n, sum(CASE WHEN probed_at IS NULL AND missing_at IS NULL THEN 1 ELSE 0 END) AS np, sum(CASE WHEN probe_status IS NOT NULL AND probe_status NOT IN ('ok', 'success', 'complete', 'completed') THEN 1 ELSE 0 END) AS pf FROM media_files`)
  c.files = f?.n ?? 0; c.notProbed = f?.np ?? 0; c.probeFailed = f?.pf ?? 0
  c.video = Object.fromEntries(Object.entries(c.video).sort((a, b) => b[1] - a[1]).slice(0, 8))
  setState(ctx.db, 'playback_census', c, now)
  return c
}

/** Playback evidence: session outcomes, conversion capacity, device sessions, and what the library would need on a default browser. */
export const playbackProbe: ProbeDef = {
  id: 'playback', heavy: false,
  run(ctx) {
    try {
      const now = ctx.now().getTime()
      const since = new Date(now - DAY).toISOString()
      const s = ctx.db.all<{ state: string; n: number }>(sql`SELECT state, count(*) AS n FROM playback_sessions WHERE started_at >= ${since} GROUP BY state`)
      const by = Object.fromEntries(s.map((r) => [r.state, r.n]))
      const total = s.reduce((a, r) => a + r.n, 0)
      const activeNow = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM playback_sessions WHERE state IN ('starting', 'playing', 'paused') AND updated_at >= ${new Date(now - 120_000).toISOString()}`)?.n ?? 0
      // Errors whose file is flagged missing: the one cause the records can actually prove.
      const errMissing = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM playback_sessions p JOIN media_files f ON f.id = p.media_file_id WHERE p.state = 'error' AND p.started_at >= ${since} AND f.missing_at IS NOT NULL`)?.n ?? 0
      const errRemote = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM playback_sessions p JOIN nodes nd ON nd.id = p.node_id WHERE p.state = 'error' AND p.started_at >= ${since} AND nd.kind = 'remote'`)?.n ?? 0
      const cd = conversionDiagnostics()
      const revoked = ctx.db.all<{ r: string | null; n: number }>(sql`SELECT revoked_reason AS r, count(*) AS n FROM device_sessions WHERE revoked_at >= ${now - 7 * DAY} GROUP BY revoked_reason`)
      const dev = ctx.db.get<{ active: number | null; expired: number | null }>(sql`SELECT sum(CASE WHEN revoked_at IS NULL AND absolute_expires_at > ${now} THEN 1 ELSE 0 END) AS active, sum(CASE WHEN revoked_at IS NULL AND absolute_expires_at <= ${now} AND absolute_expires_at > ${now - 7 * DAY} THEN 1 ELSE 0 END) AS expired FROM device_sessions`)
      const c = census(ctx)
      return result(ctx, 'playback', 'ok', {
        sessions24h: { total, errors: by.error ?? 0, errorsFileMissing: errMissing, errorsRemote: errRemote, activeNow },
        conversion: { active: cd.active, max: cd.max, perUserMax: cd.perUserMax, rejectedBusy: cd.rejectedBusy, rejectedPerUser: cd.rejectedPerUser, uptimeSec: Math.round(ctx.uptimeSec?.() ?? process.uptime()) },
        deviceSessions: { active: dev?.active ?? 0, expiredUnrevoked7d: dev?.expired ?? 0, replayRevoked7d: revoked.filter((r) => r.r === 'refresh_replay').reduce((a, r) => a + r.n, 0), revoked7d: revoked.reduce((a, r) => a + r.n, 0) },
        census: { at: c.at, versions: c.versions, direct: c.direct, convert: c.convert, unknown: c.unknown, topVideo: Object.entries(c.video).map(([k, n]) => `${k}:${n}`).join(','), files: c.files, notProbed: c.notProbed, probeFailed: c.probeFailed, profile: 'default web browser (mp4/webm, h264/vp9, aac/mp3/opus/vorbis)' },
      })
    } catch (e) { return failed(ctx, 'playback', e) }
  },
}
