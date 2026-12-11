import { sql } from 'drizzle-orm'
import { config } from '../../config'
import { getAuditPruneState } from '../federation/trustedHomeAuditPruner'
import { getProgressPruneState } from '../federation/trustedHomeProgressPruner'
import { getScanProgress, getLastScan } from '../library/scanProgress'
import { getIntelRuntime } from '../intel/runtime'
import { safeText } from './text'
import { ageMs, failed, getState, result, setState, type ProbeDef } from './probeKit'
import type { FactValue } from './types'

const DAY = 86_400_000

/** What the Home's own background jobs have done, as far as each job lets anyone observe. Unobservable is unknown, never healthy. */
export const jobsProbe: ProbeDef = {
  id: 'jobs', heavy: false,
  run(ctx) {
    try {
      const now = ctx.now()
      const uptimeSec = Math.floor(ctx.uptimeSec?.() ?? process.uptime())
      const jobs: Array<Record<string, FactValue>> = []
      const audit = getAuditPruneState()
      jobs.push({ id: 'audit_pruner', label: 'Trusted Home audit pruning', enabled: true, intervalMs: DAY, lastRunAt: audit.lastPruneAt, lastStatus: audit.lastPruneStatus, observable: true })
      const prog = getProgressPruneState()
      jobs.push({ id: 'progress_pruner', label: 'Progress data pruning', enabled: true, intervalMs: DAY, lastRunAt: prog.lastProgressPruneAt, lastStatus: prog.lastProgressPruneStatus, observable: true })
      jobs.push({ id: 'tombstone_pruner', label: 'Tombstone pruning', enabled: true, intervalMs: DAY, lastRunAt: null, lastStatus: 'unknown', observable: false })
      // Trusted Home sync: the newest attempt across peers. Only meaningful when there are peers.
      const peers = ctx.db.get<{ n: number; last: string | null }>(sql`SELECT count(*) AS n, max(last_sync_attempt_at) AS last FROM nodes WHERE kind = 'remote' AND relationship_revoked_at IS NULL`)
      jobs.push({ id: 'trusted_home_sync', label: 'Trusted Home sync', enabled: config.trustedHomeSyncEnabled && (peers?.n ?? 0) > 0, intervalMs: config.trustedHomeSyncIntervalMs, lastRunAt: peers?.last ?? null, lastStatus: peers?.last ? 'ok' : 'not_run', observable: true })
      for (const name of ['probes', 'digest']) {
        const r = ctx.db.get<{ started_at: string; outcome: string }>(sql`SELECT started_at, outcome FROM admin_job_runs WHERE job = ${name} ORDER BY started_at DESC LIMIT 1`)
        jobs.push({ id: `admin_${name}`, label: name === 'probes' ? 'Health checks' : 'Weekly digest', enabled: true, intervalMs: name === 'probes' ? 0 : 7 * DAY, lastRunAt: r?.started_at ?? null, lastStatus: r ? (r.outcome === 'ok' ? 'ok' : 'failed') : 'not_run', observable: true })
      }
      return result(ctx, 'jobs', 'ok', { uptimeSec, now: now.toISOString(), jobs })
    } catch (e) { return failed(ctx, 'jobs', e) }
  },
}

/** Library scans: stuck `scanning` status without a running scan (process restarted mid-scan) and scans that stopped making progress. */
export const scansProbe: ProbeDef = {
  id: 'scans', heavy: false,
  run(ctx) {
    try {
      const now = ctx.now()
      const libs = ctx.db.all<{ id: string; name: string; scan_status: string; updated_at: string }>(sql`SELECT id, name, scan_status, updated_at FROM libraries WHERE node_id = ${ctx.localNodeId} ORDER BY name LIMIT 200`)
      const out: Array<Record<string, FactValue>> = []
      for (const l of libs) {
        const p = getScanProgress(l.id)
        const last = getLastScan(l.id)
        let stalledForMs: number | null = null
        if (p) {
          const key = `scan_progress:${l.id}`
          const prev = getState<{ processed: number; at: string; startedAt: string }>(ctx.db, key)
          if (!prev || prev.startedAt !== p.startedAt || prev.processed !== p.processedFiles) setState(ctx.db, key, { processed: p.processedFiles, at: now.toISOString(), startedAt: p.startedAt }, now)
          else stalledForMs = ageMs(prev.at, now)
        }
        out.push({
          id: l.id, name: l.name, scanStatus: l.scan_status, statusSince: l.updated_at, running: !!p, phase: p?.phase ?? null, processedFiles: p?.processedFiles ?? null, totalFiles: p?.totalFiles ?? null,
          stalledForMs, lastOutcome: last?.outcome ?? null, lastFinishedAt: last?.finishedAt ?? null, lastError: last?.error ? safeText(last.error, 60) : null,
        })
      }
      return result(ctx, 'scans', 'ok', { libraries: out })
    } catch (e) { return failed(ctx, 'scans', e) }
  },
}

export const enrichmentProbe: ProbeDef = {
  id: 'enrichment', heavy: false,
  run(ctx) {
    try {
      const now = ctx.now().getTime()
      const by: Record<string, number> = { pending: 0, running: 0, done: 0, failed: 0 }
      for (const r of ctx.db.all<{ status: string; n: number }>(sql`SELECT status, count(*) AS n FROM enrichment_jobs GROUP BY status`)) by[r.status] = r.n
      const oldest = ctx.db.get<{ t: number | null }>(sql`SELECT min(created_at) AS t FROM enrichment_jobs WHERE status = 'pending'`)?.t ?? null
      const stale = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM enrichment_jobs WHERE status = 'running' AND updated_at < ${now - config.enrichmentJobStaleAfterMs}`)?.n ?? 0
      const recent = ctx.db.all<{ e: string | null }>(sql`SELECT last_error AS e FROM enrichment_jobs WHERE status = 'failed' ORDER BY updated_at DESC LIMIT 3`).map((r) => safeText(r.e ?? '', 80))
      return result(ctx, 'enrichment', 'ok', {
        enabled: config.metadataEnrichmentEnabled, pending: by.pending, running: by.running, failed: by.failed, done: by.done,
        oldestPendingAgeHours: oldest === null ? null : Math.round(((now - oldest) / 3_600_000) * 10) / 10, staleRunning: stale, recentErrors: recent,
      })
    } catch (e) { return failed(ctx, 'enrichment', e) }
  },
}

/** Index health, read from the intelligence runtime's own status. A Home with intelligence off simply reports `enabled: false`. */
export const intelligenceProbe: ProbeDef = {
  id: 'intelligence', heavy: false,
  run(ctx) {
    try {
      const s = getIntelRuntime(ctx.db).status()
      if (!s.enabled) return result(ctx, 'intelligence', 'ok', { enabled: false })
      return result(ctx, 'intelligence', 'ok', {
        enabled: true, configured: s.configured, breakerOpen: s.breaker.open, breakerFailures: s.breaker.failures, configError: s.configError ? safeText(s.configError, 140) : null,
        items: s.coverage.items, docs: s.coverage.docs, embedded: s.coverage.embedded, stale: s.coverage.stale, held: s.indexing.held, lastError: s.indexing.lastError ? safeText(s.indexing.lastError, 140) : null,
        lastRunAt: s.indexing.lastRunAt,
      })
    } catch (e) { return failed(ctx, 'intelligence', e) }
  },
}
