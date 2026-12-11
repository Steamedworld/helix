import { sql } from 'drizzle-orm'
import { removeArtifact } from '../downloadArtifacts'
import { runHealthCycle } from './engine'
import { rawClient, dbSizes } from './sqlite'
import { registerAction, NotApplied, type ActionDef } from './actions'
import { hashOf } from './text'
import type { AdminContext } from './types'

const none = (raw: unknown): { ok: true; targetId: string; target: Record<string, never> } | { ok: false; message: string } =>
  raw === undefined || raw === null || (typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw as object).length === 0) ? { ok: true, targetId: 'self', target: {} } : { ok: false, message: 'This action takes no target' }

// ---- probe.rerun (read-only) -------------------------------------------------------------------------------------

const probeRerun: ActionDef<{ probe?: string }> = {
  id: 'probe.rerun', version: 1, title: 'Run the health checks again', class: 'read_only', schedulable: true, jobClass: 'probe.heavy',
  parseTarget(raw) {
    const r = (raw ?? {}) as { probe?: unknown }
    if (r.probe !== undefined && (typeof r.probe !== 'string' || !/^[a-z_]{2,30}$/.test(r.probe))) return { ok: false, message: 'Unknown check' }
    return { ok: true, targetId: typeof r.probe === 'string' ? r.probe : 'all', target: typeof r.probe === 'string' ? { probe: r.probe } : {} }
  },
  preview: () => ({ effects: ['Read the Home\'s current state and update the findings list'], sideEffects: [], resourceCost: 'A few small database reads; file checks yield to playback', recovery: [], irreversible: false, fingerprint: 'read-only', affected: [], affectedCount: 0 }),
  async run(ctx, t) {
    const r = await runHealthCycle(ctx, { trigger: 'manual', ...(t.probe ? { only: [t.probe] } : {}) })
    return { runId: r.runId, probes: Object.keys(r.probes).length }
  },
  async verify(ctx, _t, o) {
    const run = ctx.db.get<{ outcome: string }>(sql`SELECT outcome FROM admin_job_runs WHERE id = ${String(o.runId ?? '')}`)
    return { ok: run?.outcome === 'ok', detail: { recorded: !!run } }
  },
}

// ---- db.wal_checkpoint (controlled maintenance) -------------------------------------------------------------------

const walCheckpoint: ActionDef<Record<string, never>> = {
  id: 'db.wal_checkpoint', version: 1, title: 'Fold the database journal into the database', class: 'maintenance', schedulable: true, jobClass: 'maintenance.database', lockGroup: 'database',
  parseTarget: none,
  preview(ctx) {
    const s = dbSizes(ctx.db)
    if (!s.file) return { refuse: { code: 'no_database_file', message: 'The database file could not be located.' } }
    return {
      effects: ['Copy every committed change in the write-ahead journal into the database file, then truncate the journal'],
      sideEffects: ['Writes pause for a moment (at most two seconds) while the journal is folded in', 'If a long read is open the checkpoint stops early and reports it'],
      resourceCost: 'One sequential read of the journal and one write to the database', recovery: ['Nothing to undo: no data is removed, the journal\'s content moves into the database'], irreversible: false,
      fingerprint: hashOf({ file: s.file }), affected: [{ target: 'database journal' }], affectedCount: 1,
      info: { walBytes: s.walBytes, dbBytes: s.dbBytes },
    }
  },
  async run(ctx) {
    const c = rawClient(ctx.db)
    const before = dbSizes(ctx.db)
    const prevTimeout = c.pragma('busy_timeout', { simple: true }) as number
    c.pragma('busy_timeout = 2000')
    let r: { busy: number; log: number; checkpointed: number }
    try { r = (c.pragma('wal_checkpoint(TRUNCATE)') as Array<{ busy: number; log: number; checkpointed: number }>)[0] } finally { c.pragma(`busy_timeout = ${Number(prevTimeout) || 5000}`) }
    // A checkpoint that could not finish (an open reader) loses nothing, but it did not do what was approved.
    if (r.busy) throw new NotApplied('busy_readers')
    return { walBytesBefore: before.walBytes, logFrames: r.log, checkpointedFrames: r.checkpointed }
  },
  async verify(ctx, _t, o) {
    const after = dbSizes(ctx.db)
    const before = typeof o.walBytesBefore === 'number' ? o.walBytesBefore : 0
    // The journal is expected to be (near) empty; a few frames written since is fine.
    const ok = after.walBytes !== null && after.walBytes <= Math.max(256 * 1024, before * 0.1)
    return { ok, detail: { walBytesAfter: after.walBytes, dbBytes: after.dbBytes } }
  },
  async recover() { return 'unknown' },
}

// ---- cache.clear_idle (destructive) ------------------------------------------------------------------------------

/** Idle, unpinned copies only. A copy a device holds a live lease on, one being prepared, and one used in the last 15 minutes are never candidates. */
function idleArtifacts(ctx: AdminContext) {
  const now = ctx.now().getTime()
  return ctx.db.all<{ id: string; tier: string; size_bytes: number | null; last_used_at: number | null; status: string }>(sql`
    SELECT a.id, a.tier, a.size_bytes, a.last_used_at, a.status FROM download_artifacts a
    WHERE a.status IN ('ready', 'failed')
      AND NOT EXISTS (SELECT 1 FROM download_leases l WHERE l.artifact_id = a.id AND l.revoked_at IS NULL AND l.expires_at > ${now})
      AND COALESCE(a.last_used_at, a.ready_at, a.created_at) < ${now - 15 * 60_000}
    ORDER BY a.id LIMIT 2000`)
}
const stillIdle = (ctx: AdminContext, id: string): boolean => idleArtifacts(ctx).some((a) => a.id === id)

const cacheClear: ActionDef<Record<string, never>> = {
  id: 'cache.clear_idle', version: 1, title: 'Clear idle prepared copies from the conversion cache', class: 'destructive', schedulable: false, jobClass: 'maintenance.cache', touches: ['cache.conversion'], confirmPhrase: 'CLEAR IDLE COPIES', lockGroup: 'cache',
  parseTarget: none,
  preview(ctx) {
    const c = idleArtifacts(ctx)
    if (c.length === 0) return { refuse: { code: 'nothing_to_clear', message: 'There are no idle copies to clear.' } }
    return {
      effects: [`Delete ${c.length} prepared offline cop${c.length === 1 ? 'y' : 'ies'} and their records`],
      sideEffects: ['A device that has not yet downloaded a removed copy will wait while it is prepared again', 'Copies a device holds a live lease on, copies being prepared and copies used in the last 15 minutes are never removed'],
      resourceCost: 'File deletions only', recovery: ['Your original media is never touched', 'Removed copies are NOT restored; they are prepared again on demand, which takes conversion time'], irreversible: true,
      fingerprint: hashOf(c.map((a) => [a.id, a.status, a.size_bytes])),
      affected: c.slice(0, 50).map((a) => ({ id: a.id, tier: a.tier, sizeBytes: a.size_bytes })), affectedCount: c.length,
      info: { totalBytes: c.reduce((n, a) => n + (a.size_bytes ?? 0), 0) },
    }
  },
  async run(ctx, _t, h) {
    const c = idleArtifacts(ctx)
    // The work must be exactly what was approved.
    if (hashOf(c.map((a) => [a.id, a.status, a.size_bytes])) !== h.approved.fingerprint) throw new NotApplied('target_changed')
    let removed = 0, skipped = 0
    for (const a of c) {
      if (h.signal.aborted) break
      // Re-checked per item, immediately before deleting it: a lease issued meanwhile protects the copy.
      if (!stillIdle(ctx, a.id)) { skipped++; continue }
      await removeArtifact(ctx.db, ctx.dataDir, a.id)
      removed++
    }
    return { removed, skippedBecauseInUse: skipped, planned: c.length }
  },
  async verify(ctx, _t, o) {
    const left = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM download_artifacts WHERE status IN ('ready', 'failed')`)?.n ?? 0
    const planned = Number(o.planned ?? 0), removed = Number(o.removed ?? 0), skipped = Number(o.skippedBecauseInUse ?? 0)
    return { ok: removed + skipped === planned, detail: { removed, skipped, planned, remainingCopies: left } }
  },
}

// ---- audit.prune (destructive) ------------------------------------------------------------------------------------

const auditPrune: ActionDef<{ cutoff: string }> = {
  id: 'audit.prune', version: 1, title: 'Delete old Trusted Home audit events', class: 'destructive', schedulable: false, jobClass: 'maintenance.audit', touches: ['home.database'], confirmPhrase: 'DELETE AUDIT EVENTS', lockGroup: 'audit',
  parseTarget(raw) {
    const c = (raw as { cutoff?: unknown } | null)?.cutoff
    if (typeof c !== 'string') return { ok: false, message: 'A cutoff date is required' }
    const t = Date.parse(c)
    if (Number.isNaN(t)) return { ok: false, message: 'The cutoff is not a valid date' }
    return { ok: true, targetId: `before:${new Date(t).toISOString()}`, target: { cutoff: new Date(t).toISOString() } }
  },
  preview(ctx, t) {
    // Never newer than 30 days: recent audit history is what an investigation needs.
    if (Date.parse(t.cutoff) > ctx.now().getTime() - 30 * 86_400_000) return { refuse: { code: 'cutoff_too_recent', message: 'Audit events newer than 30 days are never deleted from here.' } }
    const r = ctx.db.get<{ n: number; oldest: string | null; newest: string | null }>(sql`SELECT count(*) AS n, min(occurred_at) AS oldest, max(occurred_at) AS newest FROM trusted_home_audit_events WHERE occurred_at < ${t.cutoff}`)
    if (!r || r.n === 0) return { refuse: { code: 'nothing_to_delete', message: 'No audit events are older than that.' } }
    return {
      effects: [`Delete ${r.n} Trusted Home audit event${r.n === 1 ? '' : 's'} recorded before ${t.cutoff}`],
      sideEffects: ['The history of pairing, sync and credential events before that date can no longer be reviewed'],
      resourceCost: 'One database delete', recovery: ['Not recoverable. Restore from a backup taken before this if you need the history'], irreversible: true,
      fingerprint: hashOf({ cutoff: t.cutoff, n: r.n, oldest: r.oldest, newest: r.newest }), affected: [{ before: t.cutoff, oldest: r.oldest, newest: r.newest }], affectedCount: r.n,
    }
  },
  async run(ctx, t, h) {
    const r = ctx.db.get<{ n: number; oldest: string | null; newest: string | null }>(sql`SELECT count(*) AS n, min(occurred_at) AS oldest, max(occurred_at) AS newest FROM trusted_home_audit_events WHERE occurred_at < ${t.cutoff}`)!
    if (hashOf({ cutoff: t.cutoff, n: r.n, oldest: r.oldest, newest: r.newest }) !== h.approved.fingerprint) throw new NotApplied('target_changed')
    const res = ctx.db.run(sql`DELETE FROM trusted_home_audit_events WHERE occurred_at < ${t.cutoff}`)
    return { deleted: Number(res.changes), planned: r.n }
  },
  async verify(ctx, t, o) {
    const left = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM trusted_home_audit_events WHERE occurred_at < ${t.cutoff}`)?.n ?? -1
    return { ok: left === 0 && Number(o.deleted) === Number(o.planned), detail: { remainingBefore: left } }
  },
}

let done = false
export function registerMaintenanceActions(): void {
  if (done) return
  done = true
  for (const d of [probeRerun, walCheckpoint, cacheClear, auditPrune] as Array<ActionDef<never>>) registerAction(d)
}
