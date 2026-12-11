import { randomUUID } from 'crypto'
import { sql } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { boundJson, safeText } from './text'
import type { AdminContext } from './types'
import { readAdminSettings } from './settings'
import { summarize } from './ledger'

/**
 * The in-product weekly digest. It is a summary of Helix's own records for one completed week, written once, kept for the
 * trend retention period, and shown in Helix Control. It is assembled by fixed code from the findings ledger, the action
 * ledger, backup records and schedules. Nothing in it is written by a model, sent anywhere or measured outside this Home.
 * A figure that Helix did not observe says so; an empty week is reported as empty, never as healthy.
 */
const DAY = 86_400_000
export const DIGEST_VERSION = 1

export const weekStartOf = (d: Date): string => {
  const day = (d.getUTCDay() + 6) % 7 // Monday = 0
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString()
}

export interface DigestBody {
  version: number
  weekStart: string
  weekEnd: string
  generatedAt: string
  observed: { healthChecks: number; firstCheckAt: string | null }
  findings: { opened: number; resolved: number; unresolvedNow: number; bySeverityNow: Record<string, number>; unverifiedNow: number; needsAttention: Array<{ id: string; title: string; severity: string; since: string }> }
  actions: { total: number; succeeded: number; failed: number; uncertain: number; scheduled: number; uncertainList: Array<{ action: string; at: string }> }
  protection: { destinations: number; newestBackupAt: string | null; newestBackupAgeDays: number | null; lastVerifiedAt: string | null; lastRehearsalOkAt: string | null; backupsMadeThisWeek: number }
  schedules: { configured: number; on: number; suspended: number; runsThisWeek: number }
  notes: string[]
}

export function buildDigest(ctx: AdminContext, weekStart: string): DigestBody {
  const db = ctx.db
  const ws = weekStart, we = new Date(Date.parse(weekStart) + 7 * DAY).toISOString()
  const n = (q: ReturnType<typeof sql>) => db.get<{ n: number }>(q)?.n ?? 0
  const checks = db.get<{ n: number; first: string | null }>(sql`SELECT count(*) AS n, min(started_at) AS first FROM admin_job_runs WHERE job = 'probes' AND started_at >= ${ws} AND started_at < ${we}`)
  const any = db.get<{ first: string | null }>(sql`SELECT min(started_at) AS first FROM admin_job_runs WHERE job = 'probes'`)
  const sum = summarize(db)
  const needs = db.all<{ id: string; title: string; severity: string; first_seen_at: string }>(sql`SELECT id, title, severity, first_seen_at FROM admin_findings WHERE status != 'resolved' AND severity != 'info' ORDER BY CASE severity WHEN 'action' THEN 0 ELSE 1 END, first_seen_at, id LIMIT 8`)
  const acts = db.all<{ status: string; origin: string; n: number }>(sql`SELECT status, origin, count(*) AS n FROM admin_actions WHERE class != 'record' AND created_at >= ${ws} AND created_at < ${we} AND status NOT IN ('previewed', 'expired', 'rejected') GROUP BY status, origin`)
  const by = (st: string) => acts.filter((a) => a.status === st).reduce((x, a) => x + a.n, 0)
  const unc = db.all<{ action_id: string; created_at: string }>(sql`SELECT action_id, created_at FROM admin_actions WHERE class != 'record' AND status = 'uncertain' AND created_at >= ${ws} AND created_at < ${we} ORDER BY created_at LIMIT 5`)
  const dests = n(sql`SELECT count(*) AS n FROM admin_backup_destinations`)
  const newest = db.get<{ created_at: string }>(sql`SELECT created_at FROM admin_backups WHERE created_at < ${we} ORDER BY created_at DESC LIMIT 1`)
  const ver = db.get<{ v: string | null }>(sql`SELECT max(verified_at) AS v FROM admin_backups WHERE verify_status = 'checksums_ok' AND verified_at < ${we}`)
  const reh = db.get<{ v: string | null }>(sql`SELECT max(rehearsed_at) AS v FROM admin_backups WHERE rehearsal_status = 'ok' AND rehearsed_at < ${we}`)
  const sch = db.all<{ enabled: number; last_outcome: string | null }>(sql`SELECT enabled, last_outcome FROM admin_schedules`)
  const notes = ['Compiled by Helix from its own records. No model wrote it and nothing was sent anywhere.']
  if ((checks?.n ?? 0) === 0) notes.push('No health checks ran this week, so nothing here says the Home was healthy.')
  if (dests === 0) notes.push('No backup destination is approved.')
  return {
    version: DIGEST_VERSION, weekStart: ws, weekEnd: we, generatedAt: ctx.now().toISOString(),
    observed: { healthChecks: checks?.n ?? 0, firstCheckAt: any?.first ?? null },
    findings: {
      opened: n(sql`SELECT count(*) AS n FROM admin_findings WHERE first_seen_at >= ${ws} AND first_seen_at < ${we}`),
      resolved: n(sql`SELECT count(*) AS n FROM admin_findings WHERE resolved_at >= ${ws} AND resolved_at < ${we}`),
      unresolvedNow: sum.unresolved, bySeverityNow: { ...sum.bySeverity }, unverifiedNow: sum.unverified,
      needsAttention: needs.map((f) => ({ id: f.id, title: safeText(f.title, 120), severity: f.severity, since: f.first_seen_at })),
    },
    actions: { total: acts.reduce((x, a) => x + a.n, 0), succeeded: by('succeeded'), failed: by('failed'), uncertain: by('uncertain'), scheduled: acts.filter((a) => a.origin === 'schedule').reduce((x, a) => x + a.n, 0), uncertainList: unc.map((u) => ({ action: u.action_id, at: u.created_at })) },
    protection: {
      destinations: dests, newestBackupAt: newest?.created_at ?? null, newestBackupAgeDays: newest ? Math.floor((Date.parse(we) - Date.parse(newest.created_at)) / DAY) : null,
      lastVerifiedAt: ver?.v ?? null, lastRehearsalOkAt: reh?.v ?? null, backupsMadeThisWeek: n(sql`SELECT count(*) AS n FROM admin_backups WHERE created_at >= ${ws} AND created_at < ${we}`),
    },
    schedules: { configured: sch.length, on: sch.filter((s) => s.enabled === 1).length, suspended: sch.filter((s) => (s.last_outcome ?? '').startsWith('suspended:')).length, runsThisWeek: acts.filter((a) => a.origin === 'schedule').reduce((x, a) => x + a.n, 0) },
    notes,
  }
}

export interface DigestRow { id: string; weekStart: string; createdAt: string; readAt: string | null; body: DigestBody | null }
interface Raw { id: string; week_start: string; created_at: string; body_json: string; read_at: string | null }
const toRow = (r: Raw, withBody: boolean): DigestRow => { let body: DigestBody | null = null; if (withBody) { try { body = JSON.parse(r.body_json) as DigestBody } catch { body = null } } return { id: r.id, weekStart: r.week_start, createdAt: r.created_at, readAt: r.read_at, body } }
export const listDigests = (db: DrizzleDB, limit = 26): DigestRow[] => db.all<Raw>(sql`SELECT * FROM admin_digests ORDER BY week_start DESC LIMIT ${Math.max(1, Math.min(limit, 60))}`).map((r) => toRow(r, false))
export const getDigest = (db: DrizzleDB, id: string): DigestRow | null => { const r = db.get<Raw>(sql`SELECT * FROM admin_digests WHERE id = ${id}`); return r ? toRow(r, true) : null }
export const markDigestRead = (db: DrizzleDB, id: string, now: Date): boolean => Number(db.run(sql`UPDATE admin_digests SET read_at = ${now.toISOString()} WHERE id = ${id} AND read_at IS NULL`).changes) === 1
export const unreadDigests = (db: DrizzleDB): number => db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_digests WHERE read_at IS NULL`)?.n ?? 0

/**
 * Writes the digest for the most recent COMPLETED week, once. Skipped when digests are switched off, when the week is
 * already written, or when Helix had not yet started checking by the end of that week (there is nothing to report).
 */
export function ensureWeeklyDigest(ctx: AdminContext): { created: boolean; id?: string; reason?: string } {
  if (!readAdminSettings(ctx.db).digest.enabled) return { created: false, reason: 'off' }
  const thisWeek = Date.parse(weekStartOf(ctx.now()))
  const ws = new Date(thisWeek - 7 * DAY).toISOString()
  if (ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM admin_digests WHERE week_start = ${ws}`)?.n) return { created: false, reason: 'exists' }
  const first = ctx.db.get<{ first: string | null }>(sql`SELECT min(started_at) AS first FROM admin_job_runs WHERE job = 'probes'`)?.first
  if (!first || first >= new Date(thisWeek).toISOString()) return { created: false, reason: 'not_observed' }
  const body = buildDigest(ctx, ws)
  const id = randomUUID()
  try {
    ctx.db.run(sql`INSERT INTO admin_digests (id, week_start, created_at, body_json) VALUES (${id}, ${ws}, ${ctx.now().toISOString()}, ${boundJson(body, 16_000)})`)
  } catch { return { created: false, reason: 'exists' } }
  return { created: true, id }
}
