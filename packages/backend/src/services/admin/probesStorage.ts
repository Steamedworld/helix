import { closeSync, openSync, readFileSync, readdirSync, lstatSync, statSync, readSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { sql } from 'drizzle-orm'
import { ARTIFACT_CACHE_BYTES, artifactDir } from '../downloadArtifacts'
import { dbSizes } from './sqlite'
import { PROBE_BOUNDS, failed, getState, result, setState, type ProbeDef } from './probeKit'
import { projectExhaustion, type Sample } from './projection'
import { readAdminSettings } from './settings'
import type { AdminContext, FactValue } from './types'

const DAY = 86_400_000
/** Samples are taken at most this often per metric, so the series is evenly informative and bounded. */
export const SAMPLE_SPACING_MS = 60 * 60_000

export interface WalkResult { bytes: number; entries: number; truncated: boolean }

/** Bounded directory size: entry, depth and time limits; never follows symlinks; never reads file contents. */
export function boundedSize(root: string, now: () => number = Date.now, maxEntries: number = PROBE_BOUNDS.maxWalkEntries, maxDepth: number = PROBE_BOUNDS.maxWalkDepth, deadlineMs: number = PROBE_BOUNDS.deadlineMs): WalkResult | null {
  const start = now()
  const out: WalkResult = { bytes: 0, entries: 0, truncated: false }
  try { if (!lstatSync(root).isDirectory()) return null } catch { return null }
  const stack: Array<[string, number]> = [[root, 0]]
  while (stack.length) {
    if (out.entries >= maxEntries || now() - start > deadlineMs) { out.truncated = true; break }
    const [dir, depth] = stack.pop()!
    let names: string[]
    try { names = readdirSync(dir) } catch { continue }
    for (const name of names) {
      if (out.entries >= maxEntries) { out.truncated = true; break }
      let st
      try { st = lstatSync(join(dir, name)) } catch { continue }
      out.entries++
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) { if (depth < maxDepth) stack.push([join(dir, name), depth + 1]); else out.truncated = true } else out.bytes += st.size
    }
  }
  return out
}

/** Which mount holds `path`, from the kernel's own table. `null` where that table is not readable (not Linux). */
export function mountPointOf(path: string, mountinfo?: string): string | null {
  let text = mountinfo
  if (text === undefined) { try { text = readFileSync('/proc/self/mountinfo', 'utf8') } catch { return null } }
  let best: string | null = null
  for (const line of text.split('\n')) {
    const f = line.split(' ')
    const mp = f[4]?.replace(/\\040/g, ' ')
    if (!mp) continue
    if ((path === mp || path.startsWith(mp.endsWith('/') ? mp : `${mp}/`)) && (best === null || mp.length > best.length)) best = mp
  }
  return best
}

/** Data directory, database, WAL, conversion cache and the growth series. Answers `partial` when the volume cannot be measured. */
export const storageProbe: ProbeDef = {
  id: 'storage', heavy: true,
  run(ctx) {
    try {
      const now = ctx.now()
      const settings = readAdminSettings(ctx.db)
      const vol = ctx.statfs?.(resolve(ctx.dataDir)) ?? null
      const sizes = dbSizes(ctx.db)
      const walk = boundedSize(resolve(ctx.dataDir), () => Date.now())
      const cacheDir = artifactDir(ctx.dataDir)
      const cacheWalk = boundedSize(cacheDir, () => Date.now())
      const liveCache = ctx.db.get<{ n: number; bytes: number | null }>(sql`SELECT count(*) AS n, sum(size_bytes) AS bytes FROM download_artifacts WHERE status IN ('ready', 'preparing')`)
      const facts: Record<string, FactValue | FactValue[] | Record<string, FactValue>> = {
        volumeAvailable: vol !== null, totalBytes: vol?.total ?? null, availBytes: vol?.avail ?? null, freePct: vol && vol.total > 0 ? Math.round((vol.avail / vol.total) * 1000) / 10 : null,
        dbBytes: sizes.dbBytes, walBytes: sizes.walBytes, freePages: sizes.freePages, pageSize: sizes.pageSize, pageCount: sizes.pageCount,
        dataDirBytes: walk?.bytes ?? null, dataDirEntries: walk?.entries ?? null, dataDirTruncated: walk?.truncated ?? null,
        cacheBytes: cacheWalk?.bytes ?? 0, cacheBudgetBytes: ARTIFACT_CACHE_BYTES, cacheArtifacts: liveCache?.n ?? 0, cacheDirExists: cacheWalk !== null,
      }
      // Growth series: one sample per metric per hour at most, written only from a complete observation.
      if (vol) {
        for (const [metric, value] of [['data.used_bytes', vol.total - vol.avail], ['db.bytes', sizes.dbBytes], ['wal.bytes', sizes.walBytes], ['cache.bytes', cacheWalk?.bytes ?? 0]] as Array<[string, number | null]>) {
          if (value === null) continue
          const last = ctx.db.get<{ at: string }>(sql`SELECT at FROM admin_samples WHERE metric = ${metric} ORDER BY at DESC LIMIT 1`)
          if (!last || now.getTime() - Date.parse(last.at) >= SAMPLE_SPACING_MS) ctx.db.run(sql`INSERT INTO admin_samples (metric, at, value) VALUES (${metric}, ${now.toISOString()}, ${value})`)
        }
        const since = new Date(now.getTime() - 30 * DAY).toISOString()
        const series: Sample[] = ctx.db.all<{ at: string; value: number }>(sql`SELECT at, value FROM admin_samples WHERE metric = 'data.used_bytes' AND at >= ${since} ORDER BY at LIMIT 800`).map((r) => ({ t: Date.parse(r.at), v: r.value }))
        const t = settings.thresholds
        const p = projectExhaustion(series, vol.avail, now, { minSamples: t.projectionMinSamples, minSpanDays: t.projectionMinSpanDays, minR2: t.projectionMinR2 })
        facts.projection = { status: p.status, samples: p.samples, spanDays: p.spanDays, bytesPerDay: p.bytesPerDay, r2: p.r2, daysToFull: p.daysToFull, projectedAt: p.projectedAt }
      }
      return result(ctx, 'storage', vol ? 'ok' : 'partial', facts, vol ? {} : { errorCode: 'volume_unmeasurable' })
    } catch (e) { return failed(ctx, 'storage', e) }
  },
}

export type VolumeState = 'ok' | 'missing' | 'permission_denied' | 'not_directory' | 'io_error' | 'suspect_unmounted'

/** Classify one library root. Pure over what the file system answered, so each cause is distinguishable and testable. */
export function classifyRoot(root: string, ctx: Pick<AdminContext, 'statfs'>, history: { dev: number | null; entryCount: number | null } | null, catalogFiles: number, mountinfo?: string): {
  state: VolumeState; code: string | null; dev: number | null; parentDev: number | null; entryCount: number | null; mountPoint: string | null; availBytes: number | null; totalBytes: number | null; reason: string
} {
  const empty = { dev: null, parentDev: null, entryCount: null, mountPoint: null, availBytes: null, totalBytes: null }
  let st
  try { st = statSync(root) } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? 'UNKNOWN'
    if (code === 'ENOENT' || code === 'ENOTDIR') return { state: 'missing', code, ...empty, reason: 'The folder does not exist (or a part of its path is not a folder).' }
    if (code === 'EACCES' || code === 'EPERM') return { state: 'permission_denied', code, ...empty, reason: 'The Home is not allowed to open this folder.' }
    return { state: 'io_error', code, ...empty, reason: 'The storage did not answer (an input/output error).' }
  }
  if (!st.isDirectory()) return { state: 'not_directory', code: null, ...empty, dev: st.dev, reason: 'The library path is not a folder.' }
  let parentDev: number | null = null
  try { parentDev = statSync(dirname(root)).dev } catch { /* parent unreadable: leave unknown */ }
  let names: string[] = []
  try {
    names = readdirSync(root).slice(0, 50)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? 'UNKNOWN'
    const perm = code === 'EACCES' || code === 'EPERM'
    return { state: perm ? 'permission_denied' : 'io_error', code, ...empty, dev: st.dev, parentDev, reason: perm ? 'The Home is not allowed to list this folder.' : 'The storage did not answer when listing the folder.' }
  }
  const fsStat = ctx.statfs?.(root) ?? null
  const mountPoint = mountPointOf(resolve(root), mountinfo)
  const base = { code: null, dev: st.dev, parentDev, entryCount: names.length, mountPoint, availBytes: fsStat?.avail ?? null, totalBytes: fsStat?.total ?? null }
  // An empty folder where the catalogue holds files, or a folder that used to sit on its own device and now shares its parent's, is what an unmounted drive looks like.
  const wasSeparate = history?.dev != null && parentDev !== null && history.dev !== parentDev
  if (names.length === 0 && catalogFiles > 0) return { state: 'suspect_unmounted', ...base, reason: 'The folder is empty but the catalogue lists files here. An unplugged or unmounted drive leaves exactly this behind.' }
  if (wasSeparate && st.dev === parentDev) return { state: 'suspect_unmounted', ...base, reason: 'This folder used to be on its own storage device and now shares its parent\'s, which usually means the device is no longer mounted.' }
  return { state: 'ok', ...base, reason: 'The folder is available.' }
}

/** Availability of each local library's storage, with the cause told apart: absent, unreadable, not permitted, or apparently unmounted. */
export const volumesProbe: ProbeDef = {
  id: 'volumes', heavy: true,
  run(ctx) {
    try {
      const now = ctx.now()
      const libs = ctx.db.all<{ id: string; name: string; root_path: string }>(sql`SELECT id, name, root_path FROM libraries WHERE node_id = ${ctx.localNodeId} ORDER BY name LIMIT 200`)
      const out: Array<Record<string, FactValue>> = []
      for (const l of libs) {
        const files = ctx.db.get<{ n: number; missing: number }>(sql`SELECT count(*) AS n, sum(CASE WHEN missing_at IS NOT NULL THEN 1 ELSE 0 END) AS missing FROM media_files WHERE library_id = ${l.id}`)
        const key = `library_root:${l.id}`
        const hist = getState<{ dev: number | null; entryCount: number | null; lastOkAt: string | null }>(ctx.db, key)
        const c = classifyRoot(l.root_path, ctx, hist, (files?.n ?? 0) - (files?.missing ?? 0))
        // Only a healthy observation updates the remembered device; an unmounted folder must not overwrite what it used to be.
        if (c.state === 'ok') setState(ctx.db, key, { dev: c.dev, entryCount: c.entryCount, lastOkAt: now.toISOString() }, now)
        out.push({ id: l.id, name: l.name, state: c.state, code: c.code, reason: c.reason, mountPoint: c.mountPoint, totalBytes: c.totalBytes, availBytes: c.availBytes, catalogFiles: files?.n ?? 0, catalogMissingFlagged: files?.missing ?? 0, lastOkAt: hist?.lastOkAt ?? null })
      }
      return result(ctx, 'volumes', 'ok', { libraries: out })
    } catch (e) { return failed(ctx, 'volumes', e) }
  },
}

// Small helper retained for the backup module: read the first bytes of a file without loading it.
export function readHead(path: string, n: number): Buffer | null {
  let fd: number | null = null
  try { fd = openSync(path, 'r'); const b = Buffer.alloc(n); const r = readSync(fd, b, 0, n, 0); return b.subarray(0, r) } catch { return null } finally { if (fd !== null) closeSync(fd) }
}
