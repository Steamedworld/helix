import { statSync } from 'fs'
import { relative, sep } from 'path'
import { sql } from 'drizzle-orm'
import { compareCopies } from '../library/equivalence'
import { PROBE_BOUNDS, failed, getState, result, setState, type ProbeDef } from './probeKit'
import { classifyRoot, type VolumeState } from './probesStorage'
import { readAdminSettings } from './settings'
import { safeText } from './text'
import type { AdminContext, FactValue } from './types'

/**
 * IX-C probes. They only READ: the catalogue, and file metadata (a `stat`, never an open or a read of media). They never
 * move, modify, delete or re-scan anything, and they never trust a file system answer from storage that looks unmounted.
 */

const DAY = 86_400_000
const MAX_LIBRARIES = 50

interface Lib { id: string; name: string; root: string }
const localLibraries = (ctx: AdminContext): Lib[] =>
  ctx.db.all<{ id: string; name: string; root_path: string }>(sql`SELECT id, name, root_path FROM libraries WHERE node_id = ${ctx.localNodeId} ORDER BY name, id LIMIT ${MAX_LIBRARIES}`).map((l) => ({ id: l.id, name: safeText(l.name, 120), root: l.root_path }))

/** Volume state of one library, read through the same classifier the storage probe uses, without touching its remembered device. */
function volumeStateOf(ctx: AdminContext, l: Lib): { state: VolumeState; reason: string } {
  const files = ctx.db.get<{ n: number; missing: number | null }>(sql`SELECT count(*) AS n, sum(CASE WHEN missing_at IS NOT NULL THEN 1 ELSE 0 END) AS missing FROM media_files WHERE library_id = ${l.id}`)
  const hist = getState<{ dev: number | null; entryCount: number | null }>(ctx.db, `library_root:${l.id}`)
  const c = classifyRoot(l.root, ctx, hist, (files?.n ?? 0) - (files?.missing ?? 0))
  return { state: c.state, reason: c.reason }
}

// ---- file integrity -------------------------------------------------------------------------------------------------

export interface SweepCounts { checked: number; ok: number; missing: number; unreadable: number; changed: number; flaggedButPresent: number; missingExamples: string[]; unreadableExamples: string[] }
const emptyCounts = (): SweepCounts => ({ checked: 0, ok: 0, missing: 0, unreadable: 0, changed: 0, flaggedButPresent: 0, missingExamples: [], unreadableExamples: [] })
export interface SweepState { cursor: string; startedAt: string | null; current: SweepCounts; last: (SweepCounts & { completedAt: string; totalFiles: number }) | null }

export type FileVerdict = 'ok' | 'missing' | 'unreadable' | 'changed'
/** What one `stat` says about one catalogued file. Pure over the answer, so every cause is testable. */
export function judgeFile(stat: { isFile: boolean; size: number } | { errorCode: string }, catalogued: { size: number | null }): FileVerdict {
  if ('errorCode' in stat) {
    if (stat.errorCode === 'ENOENT' || stat.errorCode === 'ENOTDIR') return 'missing'
    return 'unreadable'   // EACCES, EPERM, EIO, ELOOP, … : the file may well exist, so it is NEVER called missing
  }
  if (!stat.isFile) return 'unreadable'
  if (catalogued.size !== null && catalogued.size !== stat.size) return 'changed'
  return 'ok'
}

const statOne = (path: string): { isFile: boolean; size: number } | { errorCode: string } => {
  try { const s = statSync(path); return { isFile: s.isFile(), size: s.size } } catch (e) { return { errorCode: (e as NodeJS.ErrnoException).code ?? 'UNKNOWN' } }
}

/**
 * Rotating-cursor file checks. Each cycle looks at a bounded batch of files per library, only where the library's storage
 * answers normally, and carries on from where the last cycle stopped. A batch in which every file is "missing" is read as
 * a storage problem, not as 400 deletions, and is discarded. Counts of a full sweep are kept as `last`.
 */
export const integrityProbe: ProbeDef = {
  id: 'integrity', heavy: true,
  run(ctx) {
    try {
      const libs = localLibraries(ctx)
      const budgetTotal = PROBE_BOUNDS.maxFileChecks
      const perLib = Math.max(10, Math.floor(budgetTotal / Math.max(1, libs.length)))
      const startedMs = performance.now()
      let truncated = false
      const out: Array<Record<string, FactValue | FactValue[] | Record<string, FactValue>>> = []
      for (const l of libs) {
        const vol = volumeStateOf(ctx, l)
        const total = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_files WHERE library_id = ${l.id}`)?.n ?? 0
        const key = `integrity:${l.id}`
        const st: SweepState = getState<SweepState>(ctx.db, key) ?? { cursor: '', startedAt: null, current: emptyCounts(), last: null }
        const entry: Record<string, FactValue | FactValue[] | Record<string, FactValue>> = { id: l.id, name: l.name, volumeState: vol.state, totalFiles: total }
        if (vol.state !== 'ok') {
          // Not looked at: the answer would be about the storage, not about the files.
          entry.observable = false
        } else if (performance.now() - startedMs > PROBE_BOUNDS.statDeadlineMs) {
          entry.observable = false; entry.deferred = true; truncated = true
        } else {
          entry.observable = true
          const now = ctx.now().toISOString()
          if (!st.startedAt) st.startedAt = now
          const batch = ctx.db.all<{ id: string; path: string; size_bytes: number | null; missing_at: number | null }>(sql`SELECT id, path, size_bytes, missing_at FROM media_files WHERE library_id = ${l.id} AND id > ${st.cursor} ORDER BY id LIMIT ${perLib}`)
          const c = emptyCounts()
          let processed = 0
          let cursor = st.cursor
          for (const f of batch) {
            if (processed > 0 && processed % 25 === 0 && performance.now() - startedMs > PROBE_BOUNDS.statDeadlineMs) { truncated = true; break }
            const v = judgeFile((ctx.statFile ?? statOne)(f.path), { size: f.size_bytes })
            c.checked++; processed++; cursor = f.id
            const rel = (() => { const r = relative(l.root, f.path); return r.startsWith('..') ? '(outside the library folder)' : safeText(r.split(sep).join('/'), 200) })()
            if (v === 'ok') c.ok++
            else if (v === 'changed') c.changed++
            else if (v === 'missing') { c.missing++; if (c.missingExamples.length < PROBE_BOUNDS.maxExamples) c.missingExamples.push(rel) }
            else { c.unreadable++; if (c.unreadableExamples.length < PROBE_BOUNDS.maxExamples) c.unreadableExamples.push(rel) }
            if ((v === 'ok' || v === 'changed') && f.missing_at !== null) c.flaggedButPresent++
          }
          if (c.checked >= 5 && c.missing === c.checked) {
            // Every file in the batch is gone at once: that is what a vanished mount looks like. Discard the batch, keep the cursor.
            entry.observable = false; entry.volumeState = 'suspect_unmounted'
            entry.note = 'Every file checked in this batch was absent at once, which points at the storage rather than the files. The batch was discarded.'
          } else {
            st.current = {
              checked: st.current.checked + c.checked, ok: st.current.ok + c.ok, missing: st.current.missing + c.missing, unreadable: st.current.unreadable + c.unreadable,
              changed: st.current.changed + c.changed, flaggedButPresent: st.current.flaggedButPresent + c.flaggedButPresent,
              missingExamples: [...st.current.missingExamples, ...c.missingExamples].slice(0, PROBE_BOUNDS.maxExamples),
              unreadableExamples: [...st.current.unreadableExamples, ...c.unreadableExamples].slice(0, PROBE_BOUNDS.maxExamples),
            }
            st.cursor = cursor
            const finished = batch.length < perLib && processed === batch.length
            if (finished) {
              st.last = { ...st.current, completedAt: now, totalFiles: total }
              st.current = emptyCounts(); st.cursor = ''; st.startedAt = null
            }
            setState(ctx.db, key, st, ctx.now())
          }
        }
        const cur = st.current
        const cov = total > 0 ? Math.min(100, Math.round((cur.checked / total) * 100)) : 100
        entry.sweep = { checked: cur.checked, missing: cur.missing, unreadable: cur.unreadable, changed: cur.changed, flaggedButPresent: cur.flaggedButPresent, coveragePct: st.last && cur.checked === 0 ? 100 : cov }
        if (st.last) entry.lastSweep = { completedAt: st.last.completedAt, checked: st.last.checked, ok: st.last.ok, missing: st.last.missing, unreadable: st.last.unreadable, changed: st.last.changed, flaggedButPresent: st.last.flaggedButPresent, totalFiles: st.last.totalFiles }
        entry.missingExamples = st.last && cur.checked === 0 ? st.last.missingExamples : cur.missingExamples
        entry.unreadableExamples = st.last && cur.checked === 0 ? st.last.unreadableExamples : cur.unreadableExamples
        out.push(entry)
      }
      return result(ctx, 'integrity', 'ok', { libraries: out as never }, truncated ? { truncated: true } : {})
    } catch (e) { return failed(ctx, 'integrity', e) }
  },
}

// ---- catalogue quality ----------------------------------------------------------------------------------------------

const lockedClause = (field: string) => sql.raw(`(locked_fields IS NULL OR locked_fields NOT LIKE '%"${field}"%')`)

/**
 * Catalogue inconsistencies, metadata gaps, duplicate SUGGESTIONS and the report-only hold-for-removal list. Everything is
 * a bounded SQL read. Fields an administrator locked are never counted as gaps. Duplicates reuse the existing equivalence
 * rule (same cut / probable / different edition), so a different edition is not offered as a duplicate. Nothing is merged.
 */
export const catalogueProbe: ProbeDef = {
  id: 'catalogue', heavy: true,
  run(ctx) {
    try {
      const settings = readAdminSettings(ctx.db)
      const now = ctx.now()
      const libs = localLibraries(ctx)
      const ids = libs.map((l) => l.id)
      const libOut: Array<Record<string, FactValue | FactValue[] | Array<Record<string, FactValue>> | Record<string, FactValue>>> = []
      const unmatchedCut = new Date(now.getTime() - settings.thresholds.longUnmatchedDays * DAY).toISOString().slice(0, 19).replace('T', ' ')
      const holdCutMs = now.getTime() - settings.thresholds.holdForRemovalDays * DAY
      for (const l of libs) {
        const vol = volumeStateOf(ctx, l)
        const entry: Record<string, FactValue | FactValue[] | Array<Record<string, FactValue>> | Record<string, FactValue>> = { id: l.id, name: l.name, volumeState: vol.state }
        const files = ctx.db.get<{ n: number; flagged: number | null }>(sql`SELECT count(*) AS n, sum(CASE WHEN missing_at IS NOT NULL THEN 1 ELSE 0 END) AS flagged FROM media_files WHERE library_id = ${l.id}`)
        const nFiles = files?.n ?? 0, flagged = files?.flagged ?? 0
        entry.files = nFiles; entry.flaggedMissing = flagged
        // A scan of an unmounted folder flags almost everything. That pattern is a storage problem, not a clear-out.
        entry.massFlagged = nFiles >= 20 && flagged / nFiles >= 0.9
        const orphan = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_items i WHERE i.library_id = ${l.id} AND i.kind IN ('movie', 'episode', 'track') AND NOT EXISTS (SELECT 1 FROM media_files f WHERE f.media_item_id = i.id)`)?.n ?? 0
        entry.itemsWithoutFiles = orphan
        entry.orphanExamples = ctx.db.all<{ title: string }>(sql`SELECT title FROM media_items i WHERE i.library_id = ${l.id} AND i.kind IN ('movie', 'episode', 'track') AND NOT EXISTS (SELECT 1 FROM media_files f WHERE f.media_item_id = i.id) ORDER BY title, id LIMIT ${PROBE_BOUNDS.maxExamples}`).map((r) => safeText(r.title, 120))
        entry.danglingParents = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_items i WHERE i.library_id = ${l.id} AND i.parent_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM media_items p WHERE p.id = i.parent_id)`)?.n ?? 0

        const q = ctx.db.get<{ total: number; no_poster: number | null; no_year: number | null; no_overview: number | null; no_genre: number | null }>(sql`
          SELECT count(*) AS total,
            sum(CASE WHEN poster_path IS NULL OR poster_path = '' THEN 1 ELSE 0 END) AS no_poster,
            sum(CASE WHEN year IS NULL AND ${lockedClause('year')} THEN 1 ELSE 0 END) AS no_year,
            sum(CASE WHEN (overview IS NULL OR overview = '') AND ${lockedClause('overview')} THEN 1 ELSE 0 END) AS no_overview,
            sum(CASE WHEN NOT EXISTS (SELECT 1 FROM media_genres g WHERE g.media_item_id = media_items.id) AND ${lockedClause('genres')} THEN 1 ELSE 0 END) AS no_genre
          FROM media_items WHERE library_id = ${l.id} AND kind IN ('movie', 'show')`)
        entry.titles = q?.total ?? 0
        entry.gaps = { noPoster: q?.no_poster ?? 0, noYear: q?.no_year ?? 0, noOverview: q?.no_overview ?? 0, noGenre: q?.no_genre ?? 0 }
        entry.lockedExcluded = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM media_items WHERE library_id = ${l.id} AND kind IN ('movie', 'show') AND locked_fields IS NOT NULL AND locked_fields != ''`)?.n ?? 0

        const um = ctx.db.all<{ metadata_status: string; n: number }>(sql`
          SELECT metadata_status, count(*) AS n FROM media_items
          WHERE library_id = ${l.id} AND kind IN ('movie', 'show') AND metadata_status IN ('unknown', 'needs_review')
            AND COALESCE(datetime(metadata_updated_at / 1000, 'unixepoch'), replace(substr(created_at, 1, 19), 'T', ' ')) < ${unmatchedCut}
          GROUP BY metadata_status`)
        entry.longUnmatched = um.reduce((a, r) => a + r.n, 0)
        entry.longUnmatchedByStatus = Object.fromEntries(um.map((r) => [r.metadata_status, r.n]))

        // Hold-for-removal: report only. Every file of the title has been flagged missing for longer than the period, the
        // storage answers normally, and the library does not look mass-unmounted. Helix removes nothing and holds nothing.
        if (vol.state === 'ok' && !entry.massFlagged) {
          const base = sql`FROM media_items i JOIN media_files f ON f.media_item_id = i.id WHERE i.library_id = ${l.id} AND i.kind IN ('movie', 'episode', 'track') GROUP BY i.id
            HAVING sum(CASE WHEN f.missing_at IS NULL THEN 1 ELSE 0 END) = 0 AND max(f.missing_at) < ${holdCutMs}`
          entry.holdCount = ctx.db.get<{ n: number }>(sql`SELECT count(*) AS n FROM (SELECT i.id ${base})`)?.n ?? 0
          entry.holdExamples = ctx.db.all<{ id: string; title: string; year: number | null; kind: string; since: number }>(sql`SELECT i.id, i.title, i.year, i.kind, max(f.missing_at) AS since ${base} ORDER BY since ASC, i.id LIMIT ${PROBE_BOUNDS.maxExamples * 2}`)
            .map((r) => ({ id: r.id, title: safeText(r.title, 120), year: r.year, kind: r.kind, missingSince: new Date(r.since).toISOString() }))
        } else {
          entry.holdCount = 0; entry.holdExamples = []; entry.holdWithheld = true
        }
        libOut.push(entry)
      }

      // Duplicate suggestions across the local libraries. Grouped on stable identity, then checked with the equivalence rule.
      const groups: Array<Record<string, FactValue>> = []
      let truncated = false
      if (ids.length > 0) {
        const inLibs = sql.join(ids.map((i) => sql`${i}`), sql`, `)
        type G = { basis: string; title: string; year: number | null; n: number; key: string }
        const byTmdb = ctx.db.all<G>(sql`SELECT 'tmdb' AS basis, min(title) AS title, min(year) AS year, count(*) AS n, external_tmdb_id AS key FROM media_items WHERE kind = 'movie' AND library_id IN (${inLibs}) AND external_tmdb_id IS NOT NULL AND external_tmdb_id != '' GROUP BY external_tmdb_id HAVING count(*) > 1 ORDER BY count(*) DESC, external_tmdb_id LIMIT ${PROBE_BOUNDS.maxDuplicateGroups + 1}`)
        const byTitle = ctx.db.all<G>(sql`SELECT 'title_year' AS basis, min(title) AS title, year, count(*) AS n, lower(title) || '|' || year AS key FROM media_items WHERE kind = 'movie' AND library_id IN (${inLibs}) AND year IS NOT NULL GROUP BY lower(title), year HAVING count(*) > 1 ORDER BY count(*) DESC, lower(title) LIMIT ${PROBE_BOUNDS.maxDuplicateGroups + 1}`)
        const byEpisode = ctx.db.all<G>(sql`SELECT 'episode' AS basis, min(title) AS title, season_number AS year, count(*) AS n, parent_id || '|' || season_number || '|' || episode_number AS key FROM media_items WHERE kind = 'episode' AND library_id IN (${inLibs}) AND parent_id IS NOT NULL AND season_number IS NOT NULL AND episode_number IS NOT NULL GROUP BY parent_id, season_number, episode_number HAVING count(*) > 1 ORDER BY count(*) DESC, parent_id LIMIT ${PROBE_BOUNDS.maxDuplicateGroups + 1}`)
        const seenSets = new Set<string>()
        for (const g of [...byTmdb, ...byTitle, ...byEpisode]) {
          if (groups.length >= PROBE_BOUNDS.maxDuplicateGroups) { truncated = true; break }
          const members = g.basis === 'tmdb'
            ? ctx.db.all<{ id: string }>(sql`SELECT id FROM media_items WHERE kind = 'movie' AND library_id IN (${inLibs}) AND external_tmdb_id = ${g.key} ORDER BY id LIMIT 6`)
            : g.basis === 'title_year'
              ? ctx.db.all<{ id: string }>(sql`SELECT id FROM media_items WHERE kind = 'movie' AND library_id IN (${inLibs}) AND lower(title) || '|' || year = ${g.key} ORDER BY id LIMIT 6`)
              : ctx.db.all<{ id: string }>(sql`SELECT id FROM media_items WHERE kind = 'episode' AND library_id IN (${inLibs}) AND parent_id || '|' || season_number || '|' || episode_number = ${g.key} ORDER BY id LIMIT 6`)
          const setKey = members.map((m) => m.id).join(',')
          if (seenSets.has(setKey)) continue
          seenSets.add(setKey)
          const levels = members.slice(1).map((m) => compareCopies(ctx.db, members[0].id, m.id).level)
          if (levels.every((x) => x === 'mismatch')) continue       // different editions or cuts: not duplicates
          const level = levels.includes('mismatch') ? 'probable' : levels.every((x) => x === 'verified') ? 'verified' : 'probable'
          groups.push({ basis: g.basis, title: safeText(g.title, 120), year: g.basis === 'episode' ? null : g.year, copies: g.n, level, itemIds: members.map((m) => m.id).join(',') })
        }
      }
      return result(ctx, 'catalogue', 'ok', { libraries: libOut as never, duplicateGroups: groups as never, duplicatesTruncated: truncated }, truncated ? { truncated: true } : {})
    } catch (e) { return failed(ctx, 'catalogue', e) }
  },
}
