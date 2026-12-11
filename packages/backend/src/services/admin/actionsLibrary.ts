import { sql } from 'drizzle-orm'
import { config } from '../../config'
import { enrichmentQueue } from '../enrichmentQueue'
import { scanLibrary } from '../scanner'
import { ScanAlreadyRunningError, ScanCancelledError, beginScan, endScan, getLastScan, getScanProgress, requestScanCancel } from '../library/scanProgress'
import { rebuildSearchIndex, searchIndexAvailable } from '../library/searchIndex'
import { NotApplied, registerAction, type ActionDef } from './actions'
import { getState } from './probeKit'
import { classifyRoot } from './probesStorage'
import { hashOf, safeText } from './text'

const none = (raw: unknown): { ok: true; targetId: string; target: Record<string, never> } | { ok: false; message: string } =>
  raw === undefined || raw === null || (typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw as object).length === 0) ? { ok: true, targetId: 'self', target: {} } : { ok: false, message: 'This action takes no target' }

// ---- library.scan ---------------------------------------------------------------------------------------------------

interface LibRow { id: string; node_id: string; name: string; kind: string; root_path: string; scan_status: string; created_at: string; updated_at: string }

/**
 * Scan one local library, on an administrator's approval, with a storage check first. The existing scanner flags every
 * file "missing" when it finds a mounted-but-empty folder, so this action refuses (it fails closed) when the library's
 * storage looks unmounted, absent or unreadable. It never deletes catalogue entries or media: files that are not found
 * are only flagged, and the flag clears on the next scan that finds them.
 */
const libraryScan: ActionDef<{ libraryId: string }> = {
  id: 'library.scan', version: 1, title: 'Scan a library', class: 'maintenance', schedulable: false, jobClass: 'library.scan', lockGroup: 'library.scan',
  parseTarget(raw) {
    const id = (raw as { libraryId?: unknown } | null)?.libraryId
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return { ok: false, message: 'A library id is required' }
    return { ok: true, targetId: `library:${id}`, target: { libraryId: id } }
  },
  preview(ctx, t) {
    const lib = ctx.db.get<LibRow>(sql`SELECT * FROM libraries WHERE id = ${t.libraryId}`)
    if (!lib) return { refuse: { code: 'not_found', message: 'That library does not exist.' } }
    if (lib.node_id !== ctx.localNodeId) return { refuse: { code: 'not_local', message: 'Only libraries on this Home can be scanned.' } }
    if (getScanProgress(lib.id)) return { refuse: { code: 'scan_running', message: 'A scan is already running for this library.' } }
    const files = ctx.db.get<{ n: number; flagged: number | null }>(sql`SELECT count(*) AS n, sum(CASE WHEN missing_at IS NOT NULL THEN 1 ELSE 0 END) AS flagged FROM media_files WHERE library_id = ${lib.id}`)
    const hist = getState<{ dev: number | null; entryCount: number | null }>(ctx.db, `library_root:${lib.id}`)
    const c = classifyRoot(lib.root_path, ctx, hist, (files?.n ?? 0) - (files?.flagged ?? 0))
    if (c.state !== 'ok') return { refuse: { code: `storage_${c.state}`, message: `${c.reason} A scan now could flag every file as missing, so Helix will not start one. Fix the storage first.` } }
    return {
      effects: [`Read the folder "${safeText(lib.name, 80)}" and update the catalogue to match it`, 'Add titles for new files, refresh details for changed files, and flag files that are no longer found (they are flagged, never deleted)', 'Queue a metadata refresh for new titles'],
      sideEffects: ['Reads file information and runs the media analyser on new or changed files, which uses CPU and disk', 'Titles whose files are not found stay in the catalogue, flagged, until the files return'],
      resourceCost: 'Proportional to the number of files; a first scan of a large library can take a long time. It can be cancelled.',
      recovery: ['Nothing is deleted. Flags clear on the next scan that finds the files again.', 'Media files are only read, never moved or modified'],
      irreversible: false,
      fingerprint: hashOf({ root: lib.root_path, state: c.state, dev: c.dev }),
      affected: [{ library: safeText(lib.name, 80), kind: lib.kind }], affectedCount: 1,
      info: { catalogFiles: files?.n ?? 0, flaggedMissing: files?.flagged ?? 0, storageFreeBytes: c.availBytes },
    }
  },
  async run(ctx, t, h) {
    const lib = ctx.db.get<LibRow>(sql`SELECT * FROM libraries WHERE id = ${t.libraryId}`)
    if (!lib || lib.node_id !== ctx.localNodeId) throw new NotApplied('not_found')
    // The storage is checked once more at the moment of the run, not only at approval time.
    const files = ctx.db.get<{ n: number; flagged: number | null }>(sql`SELECT count(*) AS n, sum(CASE WHEN missing_at IS NOT NULL THEN 1 ELSE 0 END) AS flagged FROM media_files WHERE library_id = ${lib.id}`)
    const hist = getState<{ dev: number | null; entryCount: number | null }>(ctx.db, `library_root:${lib.id}`)
    if (classifyRoot(lib.root_path, ctx, hist, (files?.n ?? 0) - (files?.flagged ?? 0)).state !== 'ok') throw new NotApplied('storage_unavailable')
    let progress
    try { progress = beginScan(lib.id) } catch (e) { if (e instanceof ScanAlreadyRunningError) throw new NotApplied('scan_running'); throw e }
    const onAbort = () => requestScanCancel(lib.id)
    h.signal.addEventListener('abort', onAbort)
    const nowIso = () => ctx.now().toISOString()
    ctx.db.run(sql`UPDATE libraries SET scan_status = 'scanning', updated_at = ${nowIso()} WHERE id = ${lib.id}`)
    try {
      const counts = await scanLibrary({ ...lib, scan_status: 'scanning' } as never, ctx.localNodeId, ctx.db, progress)
      const summary = endScan(progress, 'completed')
      ctx.db.run(sql`UPDATE libraries SET scan_status = 'idle', updated_at = ${nowIso()} WHERE id = ${lib.id}`)
      enrichmentQueue.enqueueLibraryItems(ctx.db, lib.id).catch(() => { /* the queue reports its own failures */ })
      return { added: counts.added, updated: counts.updated, skipped: counts.skipped, flaggedMissing: summary.missing }
    } catch (e) {
      const cancelled = e instanceof ScanCancelledError
      endScan(progress, cancelled ? 'cancelled' : 'failed', cancelled ? undefined : 'scan_failed')
      ctx.db.run(sql`UPDATE libraries SET scan_status = ${cancelled ? 'idle' : 'error'}, updated_at = ${nowIso()} WHERE id = ${lib.id}`)
      throw cancelled ? new NotApplied('cancelled') : e
    } finally { h.signal.removeEventListener('abort', onAbort) }
  },
  async verify(ctx, t) {
    const last = getLastScan(t.libraryId)
    const lib = ctx.db.get<{ scan_status: string }>(sql`SELECT scan_status FROM libraries WHERE id = ${t.libraryId}`)
    return { ok: last?.outcome === 'completed' && lib?.scan_status === 'idle', detail: { outcome: last?.outcome ?? null, libraryStatus: lib?.scan_status ?? null } }
  },
  async recover(ctx, t) {
    // After a restart the scan is not running. Whether it finished is unknown; the library must not be left looking "scanning".
    ctx.db.run(sql`UPDATE libraries SET scan_status = 'idle' WHERE id = ${t.libraryId} AND scan_status = 'scanning'`)
    return 'unknown'
  },
  cancel: (_ctx, t) => requestScanCancel(t.libraryId),
}

// ---- enrichment.retry_failed ------------------------------------------------------------------------------------------

const failedJobIds = (ctx: { db: import('../../db/client').DrizzleDB }) => ctx.db.all<{ id: string }>(sql`SELECT id FROM enrichment_jobs WHERE status = 'failed' ORDER BY id LIMIT 5001`).map((r) => r.id)

const enrichmentRetry: ActionDef<Record<string, never>> = {
  id: 'enrichment.retry_failed', version: 1, title: 'Retry failed metadata lookups', class: 'maintenance', schedulable: true, jobClass: 'enrichment.retry', lockGroup: 'enrichment',
  parseTarget: none,
  preview(ctx) {
    if (!config.metadataEnrichmentEnabled) return { refuse: { code: 'enrichment_disabled', message: 'Metadata lookups are turned off for this Home, so there is nothing to retry.' } }
    const ids = failedJobIds(ctx)
    if (ids.length === 0) return { refuse: { code: 'nothing_to_do', message: 'No metadata lookups have failed.' } }
    const recent = ctx.db.all<{ e: string | null }>(sql`SELECT last_error AS e FROM enrichment_jobs WHERE status = 'failed' ORDER BY updated_at DESC, id LIMIT 3`).map((r) => ({ error: safeText(r.e ?? 'unknown', 100) }))
    return {
      effects: [`Put ${ids.length > 5000 ? 'more than 5000' : ids.length} failed lookup${ids.length === 1 ? '' : 's'} back in the queue as pending, with their attempt count reset`],
      sideEffects: ['The metadata provider is asked again for each title, at the queue\'s normal pace', 'Lookups that fail for the same reason will fail again'],
      resourceCost: 'The queue works through them in the background at its normal rate', recovery: ['A job that fails again is simply marked failed again'], irreversible: false,
      fingerprint: hashOf({ ids }), affected: recent, affectedCount: ids.length,
    }
  },
  async run(ctx) {
    const startedAt = ctx.now().getTime()
    const retried = await enrichmentQueue.retryFailed(ctx.db)
    return { retried, startedAt }
  },
  async verify(ctx, _t, o) {
    const startedAt = typeof o.startedAt === 'number' ? o.startedAt : 0
    // Nothing that was failed before the run may still carry its old failure. (A job that has already failed AGAIN is newer than the run.)
    const stale = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM enrichment_jobs WHERE status = 'failed' AND updated_at < ${startedAt}`)?.n ?? -1
    return { ok: stale === 0, detail: { staleFailures: stale, retried: typeof o.retried === 'number' ? o.retried : null } }
  },
  async recover() { return 'unknown' },
}

// ---- search.rebuild -----------------------------------------------------------------------------------------------------

const searchRebuild: ActionDef<Record<string, never>> = {
  id: 'search.rebuild', version: 1, title: 'Rebuild the search index', class: 'maintenance', schedulable: false, jobClass: 'search.index', touches: ['search.index'], lockGroup: 'search',
  parseTarget: none,
  preview(ctx) {
    if (!searchIndexAvailable(ctx.db)) return { refuse: { code: 'search_unavailable', message: 'This database has no search index to rebuild.' } }
    const indexed = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_search`)?.n ?? 0
    return {
      effects: ['Empty the search index and fill it again from the catalogue'],
      sideEffects: ['Search results are incomplete while it runs (normally a few seconds)'],
      resourceCost: 'One pass over the catalogue', recovery: ['The index is derived from the catalogue and can be rebuilt again at any time. No catalogue data changes.'], irreversible: false,
      fingerprint: hashOf({ available: true }), affected: [{ target: 'search index' }], affectedCount: 1, info: { indexedRows: indexed },
    }
  },
  async run(ctx) { return { rows: rebuildSearchIndex(ctx.db) } },
  async verify(ctx, _t, o) {
    const indexed = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_search`)?.n ?? -1
    return { ok: typeof o.rows === 'number' && indexed === o.rows, detail: { indexedRows: indexed } }
  },
  async recover() { return 'unknown' },
}

export function registerLibraryActions(): void {
  registerAction(libraryScan as ActionDef<never>)
  registerAction(enrichmentRetry)
  registerAction(searchRebuild)
}
