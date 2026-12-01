/**
 * Helix Offline — optimized download artifacts (Wave VI Phase 2).
 *
 * An artifact is a COMPLETE, seekable MP4 (H.264 + AAC, `+faststart`) prepared on the Home for one
 * (source file, quality tier). It is a durable file, never a live stream URL, so a lease can bind to its
 * exact size and SHA-256.
 *
 *  - Bounded work: one preparation at a time (HELIX_ARTIFACT_JOBS, default 1), a per-job wall-clock timeout,
 *    and the existing software-encoder path (no new hardware assumptions).
 *  - Bounded storage: HELIX_ARTIFACT_CACHE_MB (default 20480). Unreferenced, idle artifacts are evicted
 *    least-recently-used first; artifacts under a live lease are never evicted. If the budget cannot be
 *    met the request is refused (`artifact_storage_full`) instead of growing without limit.
 *  - Safe files: written to `<id>.part` inside the Home's own artifact directory, renamed on success,
 *    mode 0600. Only files under that directory are ever deleted; original media is never touched.
 *  - No direct access: the path is never returned. Bytes are served only through a lease on the
 *    downloads route, which re-checks device session, user and `can_download`.
 */
import { spawn } from 'child_process'
import { createHash } from 'crypto'
import { createReadStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, chmodSync } from 'fs'
import { join, resolve, sep } from 'path'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { downloadArtifacts, downloadLeases, mediaFiles, mediaStreams, mediaVersions } from '../db/schema'
import type { DrizzleDB } from '../db/client'
import { FFMPEG_BIN, detectTools, safeInputArg } from './playback/tools'
import { TONEMAP_FILTERS, videoEncoderArgs } from './playback/serverCapabilities'

export const OPTIMIZED_TIERS = ['high', 'balanced', 'saver'] as const
export type OptimizedTier = (typeof OPTIMIZED_TIERS)[number]

/** Exact policy. Heights are ceilings (never upscaled); bitrates are encoder caps (constrained CRF 23). */
export const TIER_POLICY: Record<OptimizedTier, { label: string; maxHeight: number; videoKbps: number; audioKbps: number }> = {
  high: { label: 'High quality', maxHeight: 1080, videoKbps: 6000, audioKbps: 192 },
  balanced: { label: 'Balanced', maxHeight: 720, videoKbps: 2500, audioKbps: 128 },
  saver: { label: 'Storage saver', maxHeight: 480, videoKbps: 900, audioKbps: 96 },
}
/** At most this many audio tracks are carried into an artifact (default track first). */
export const MAX_ARTIFACT_AUDIO_TRACKS = 3

export const ARTIFACT_JOBS = Math.max(1, Number(process.env.HELIX_ARTIFACT_JOBS ?? 1))
export const ARTIFACT_CACHE_BYTES = Math.max(1, Number(process.env.HELIX_ARTIFACT_CACHE_MB ?? 20480)) * 1024 * 1024
export const ARTIFACT_TIMEOUT_MS = Math.max(1, Number(process.env.HELIX_ARTIFACT_TIMEOUT_MIN ?? 240)) * 60_000
export const ARTIFACT_IDLE_MS = Math.max(1, Number(process.env.HELIX_ARTIFACT_IDLE_HOURS ?? 48)) * 3_600_000

export type ArtifactRow = typeof downloadArtifacts.$inferSelect
export type ArtifactDenied = 'artifact_storage_full' | 'artifact_unsupported_source' | 'artifact_encoder_unavailable' | 'artifact_failed'

export function isOptimizedTier(t: string): t is OptimizedTier { return (OPTIMIZED_TIERS as readonly string[]).includes(t) }

export function artifactDir(dataDir: string): string { return resolve(dataDir, 'offline-artifacts') }

/** A path is deletable only when it sits directly inside the artifact directory and looks like one of our files. */
function ownedArtifactPath(dataDir: string, name: string): string | null {
  if (!/^[0-9a-f-]{36}\.(mp4|part)$/.test(name)) return null
  const full = resolve(artifactDir(dataDir), name)
  return full.startsWith(artifactDir(dataDir) + sep) ? full : null
}
export function artifactFilePath(dataDir: string, id: string): string | null { return ownedArtifactPath(dataDir, `${id}.mp4`) }

/** Estimated size of a tier for a source: duration × (video + audio cap), never larger than the original. */
export function estimateTierBytes(tier: OptimizedTier, durationSeconds: number | null, originalBytes: number): number | null {
  if (!durationSeconds || durationSeconds <= 0) return null
  const p = TIER_POLICY[tier]
  const est = Math.round(durationSeconds * (p.videoKbps + p.audioKbps) * 1000 / 8 * 1.03)
  return Math.min(est, originalBytes)
}

export interface SourceInfo { height: number | null; durationSeconds: number | null; hdr: boolean; audioTracks: number }

export async function sourceInfo(db: DrizzleDB, file: typeof mediaFiles.$inferSelect): Promise<SourceInfo> {
  const [ver] = await db.select().from(mediaVersions).where(eq(mediaVersions.id, file.media_version_id)).limit(1)
  const streams = await db.select().from(mediaStreams).where(eq(mediaStreams.media_file_id, file.id))
  const video = streams.find((s) => s.kind === 'video')
  return {
    height: ver?.resolution_height ?? video?.height ?? null,
    durationSeconds: ver?.duration_seconds ?? null,
    hdr: !!video?.hdr_format,
    audioTracks: streams.filter((s) => s.kind === 'audio').length,
  }
}

/** ffmpeg arguments for one tier. Exported for tests; never sent to clients. */
export function buildArtifactArgs(inputPath: string, outPath: string, tier: OptimizedTier, src: SourceInfo): string[] {
  const p = TIER_POLICY[tier]
  const target = src.height && src.height <= p.maxHeight ? null : p.maxHeight // never upscale; only scale down
  const enc = videoEncoderArgs('libx264', target, { prefilters: src.hdr ? TONEMAP_FILTERS : [] })
  const audioMaps: string[] = []
  const n = Math.max(1, Math.min(MAX_ARTIFACT_AUDIO_TRACKS, src.audioTracks || 1))
  for (let i = 0; i < n; i++) audioMaps.push('-map', i === 0 ? '0:a:0?' : `0:a:${i}?`)
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-i', safeInputArg(inputPath),
    '-map', '0:v:0', ...audioMaps,
    ...enc.post, '-maxrate', `${p.videoKbps}k`, '-bufsize', `${p.videoKbps * 2}k`,
    '-c:a', 'aac', '-b:a', `${p.audioKbps}k`, '-ac', '2',
    '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1',
    '-movflags', '+faststart', '-f', 'mp4', outPath,
  ]
}

async function sha256Of(path: string): Promise<string> {
  const h = createHash('sha256')
  await new Promise<void>((res, rej) => createReadStream(path).on('data', (c) => h.update(c)).on('end', () => res()).on('error', rej))
  return h.digest('hex')
}

// ── Job queue (in-process, bounded) ───────────────────────────────────────────────────────────────────────────
interface Job { id: string; run: () => Promise<void> }
const queue: Job[] = []
let running = 0
export function artifactQueueState() { return { running, queued: queue.length, max: ARTIFACT_JOBS } }
function pump() {
  while (running < ARTIFACT_JOBS && queue.length) {
    const job = queue.shift()!
    running++
    job.run().catch(() => undefined).finally(() => { running--; pump() })
  }
}
/** Test hook: resolves when the queue is idle. */
export async function artifactsIdle(): Promise<void> {
  while (running > 0 || queue.length > 0) await new Promise((r) => setTimeout(r, 20))
}

function liveLeaseArtifactIds(db: DrizzleDB, now = Date.now()) {
  return db.select({ id: downloadLeases.artifact_id }).from(downloadLeases)
    .where(and(isNull(downloadLeases.revoked_at), sql`${downloadLeases.expires_at} > ${now}`, sql`${downloadLeases.artifact_id} IS NOT NULL`))
}

/** Evict idle, unreferenced artifacts (oldest use first) until `needBytes` fits inside the cache budget. */
export async function ensureCacheRoom(db: DrizzleDB, dataDir: string, needBytes: number, now = Date.now()): Promise<boolean> {
  const all = await db.select().from(downloadArtifacts).where(inArray(downloadArtifacts.status, ['ready', 'preparing']))
  const used = () => all.reduce((n, a) => n + (a.size_bytes ?? 0), 0)
  if (used() + needBytes <= ARTIFACT_CACHE_BYTES) return true
  const pinned = new Set((await liveLeaseArtifactIds(db, now)).map((r) => r.id))
  const candidates = all.filter((a) => a.status === 'ready' && !pinned.has(a.id)).sort((a, b) => (a.last_used_at ?? a.ready_at ?? 0) - (b.last_used_at ?? b.ready_at ?? 0))
  for (const a of candidates) {
    await removeArtifact(db, dataDir, a.id)
    const i = all.findIndex((x) => x.id === a.id); if (i >= 0) all.splice(i, 1)
    if (used() + needBytes <= ARTIFACT_CACHE_BYTES) return true
  }
  return used() + needBytes <= ARTIFACT_CACHE_BYTES
}

export async function removeArtifact(db: DrizzleDB, dataDir: string, id: string): Promise<void> {
  for (const ext of ['mp4', 'part']) { const p = ownedArtifactPath(dataDir, `${id}.${ext}`); if (p) rmSync(p, { force: true }) }
  await db.delete(downloadArtifacts).where(eq(downloadArtifacts.id, id))
}

/**
 * Find or start the artifact for (file, tier). Returns the row (status preparing/ready/failed) or a refusal.
 * A ready artifact is reused only while the source file is unchanged.
 */
export async function requestArtifact(
  db: DrizzleDB, dataDir: string,
  p: { mediaItemId: string; libraryId: string; file: typeof mediaFiles.$inferSelect; tier: OptimizedTier },
): Promise<{ ok: true; artifact: ArtifactRow } | { ok: false; code: ArtifactDenied }> {
  let st; try { st = statSync(p.file.path) } catch { return { ok: false, code: 'artifact_unsupported_source' } }
  const tools = await detectTools()
  if (!tools.ffmpeg.available) return { ok: false, code: 'artifact_encoder_unavailable' }

  const existing = await db.select().from(downloadArtifacts).where(and(eq(downloadArtifacts.media_file_id, p.file.id), eq(downloadArtifacts.tier, p.tier)))
  for (const a of existing) {
    const stale = a.source_size_bytes !== st.size || (a.source_mtime_ms !== null && Math.floor(a.source_mtime_ms) !== Math.floor(st.mtimeMs))
    if (stale) { await removeArtifact(db, dataDir, a.id); continue }
    if (a.status === 'preparing' || a.status === 'ready') {
      if (a.status === 'ready') {
        const f = artifactFilePath(dataDir, a.id)
        if (!f || !existsSync(f) || statSync(f).size !== a.size_bytes) { await removeArtifact(db, dataDir, a.id); continue }
      }
      return { ok: true, artifact: a }
    }
    if (a.status === 'failed') await removeArtifact(db, dataDir, a.id) // a new request retries a failed preparation
  }

  const src = await sourceInfo(db, p.file)
  const est = estimateTierBytes(p.tier, src.durationSeconds, st.size) ?? Math.min(st.size, 4 * 1024 * 1024 * 1024)
  if (!(await ensureCacheRoom(db, dataDir, est))) return { ok: false, code: 'artifact_storage_full' }

  const id = crypto.randomUUID()
  const row: ArtifactRow = {
    id, media_item_id: p.mediaItemId, media_file_id: p.file.id, library_id: p.libraryId, tier: p.tier, status: 'preparing',
    source_size_bytes: st.size, source_mtime_ms: st.mtimeMs, size_bytes: null, sha256: null,
    created_at: Date.now(), ready_at: null, last_used_at: null, error_code: null,
  }
  await db.insert(downloadArtifacts).values(row)
  mkdirSync(artifactDir(dataDir), { recursive: true, mode: 0o700 })
  queue.push({ id, run: () => runJob(db, dataDir, row, p.file.path, src) })
  pump()
  return { ok: true, artifact: row }
}

async function fail(db: DrizzleDB, dataDir: string, id: string, code: string) {
  const part = ownedArtifactPath(dataDir, `${id}.part`); if (part) rmSync(part, { force: true })
  await db.update(downloadArtifacts).set({ status: 'failed', error_code: code }).where(eq(downloadArtifacts.id, id))
}

async function runJob(db: DrizzleDB, dataDir: string, row: ArtifactRow, inputPath: string, src: SourceInfo): Promise<void> {
  const part = ownedArtifactPath(dataDir, `${row.id}.part`); const final = ownedArtifactPath(dataDir, `${row.id}.mp4`)
  if (!part || !final) return fail(db, dataDir, row.id, 'bad_path')
  const args = buildArtifactArgs(inputPath, part, row.tier as OptimizedTier, src)
  const code = await new Promise<number | 'timeout' | 'spawn'>((res) => {
    let done = false
    const proc = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'ignore', 'ignore'] })
    const timer = setTimeout(() => { if (!done) { done = true; proc.kill('SIGKILL'); res('timeout') } }, ARTIFACT_TIMEOUT_MS)
    proc.on('error', () => { if (!done) { done = true; clearTimeout(timer); res('spawn') } })
    proc.on('close', (c) => { if (!done) { done = true; clearTimeout(timer); res(c ?? -1) } })
  })
  if (code !== 0) return fail(db, dataDir, row.id, code === 'timeout' ? 'timeout' : 'encode_failed')
  try {
    const size = statSync(part).size
    if (size <= 0) return fail(db, dataDir, row.id, 'empty_output')
    // The source may have been replaced while encoding: do not publish an artifact built from a file that changed.
    const now = statSync(inputPath)
    if (now.size !== row.source_size_bytes) return fail(db, dataDir, row.id, 'source_changed')
    const sha = await sha256Of(part)
    renameSync(part, final); chmodSync(final, 0o600)
    await db.update(downloadArtifacts).set({ status: 'ready', size_bytes: size, sha256: sha, ready_at: Date.now() }).where(eq(downloadArtifacts.id, row.id))
  } catch {
    await fail(db, dataDir, row.id, 'finalize_failed')
  }
}

export async function touchArtifact(db: DrizzleDB, id: string) {
  await db.update(downloadArtifacts).set({ last_used_at: Date.now() }).where(eq(downloadArtifacts.id, id))
}

/**
 * Housekeeping (startup and hourly): remove abandoned/failed/idle artifacts, orphan `.part`/`.mp4` files and
 * artifacts whose source file is gone or changed. Artifacts under a live lease are kept. Never touches anything
 * outside the artifact directory.
 */
export async function cleanupArtifacts(db: DrizzleDB, dataDir: string, now = Date.now()): Promise<{ removed: number; orphanFiles: number }> {
  const pinned = new Set((await liveLeaseArtifactIds(db, now)).map((r) => r.id))
  const rows = await db.select().from(downloadArtifacts)
  let removed = 0
  for (const a of rows) {
    const [f] = await db.select().from(mediaFiles).where(eq(mediaFiles.id, a.media_file_id)).limit(1)
    let sourceBad = !f || f.missing_at !== null
    if (!sourceBad && f) { try { sourceBad = statSync(f.path).size !== a.source_size_bytes } catch { sourceBad = true } }
    const abandonedPreparing = a.status === 'preparing' && now - a.created_at > ARTIFACT_TIMEOUT_MS + 60_000 && !(running > 0 || queue.length > 0)
    const idle = a.status === 'ready' && now - (a.last_used_at ?? a.ready_at ?? a.created_at) > ARTIFACT_IDLE_MS
    const failedOld = a.status === 'failed' && now - a.created_at > 3_600_000
    if (pinned.has(a.id) && !sourceBad) continue
    if (sourceBad || abandonedPreparing || idle || failedOld) { await removeArtifact(db, dataDir, a.id); removed++ }
  }
  let orphanFiles = 0
  const dir = artifactDir(dataDir)
  if (existsSync(dir)) {
    const known = new Set((await db.select({ id: downloadArtifacts.id }).from(downloadArtifacts)).map((r) => r.id))
    for (const name of readdirSync(dir)) {
      const full = ownedArtifactPath(dataDir, name); if (!full) continue
      const id = name.replace(/\.(mp4|part)$/, '')
      const inFlight = name.endsWith('.part') && known.has(id)
      if (!known.has(id) || (name.endsWith('.part') && !inFlight)) { rmSync(full, { force: true }); orphanFiles++ }
    }
  }
  return { removed, orphanFiles }
}

export function startArtifactHousekeeping(db: DrizzleDB, dataDir: string): () => void {
  // The job queue lives in memory: any row still "preparing" from a previous process can never finish.
  void (async () => {
    await db.update(downloadArtifacts).set({ status: 'failed', error_code: 'interrupted' }).where(eq(downloadArtifacts.status, 'preparing'))
    await cleanupArtifacts(db, dataDir)
  })().catch(() => undefined)
  const t = setInterval(() => { void cleanupArtifacts(db, dataDir).catch(() => undefined) }, 3_600_000)
  t.unref?.()
  return () => clearInterval(t)
}
