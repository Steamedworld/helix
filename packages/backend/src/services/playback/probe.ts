import { promises as fs } from 'fs'
import { basename, dirname, extname } from 'path'
import { eq } from 'drizzle-orm'
import type { DrizzleDB } from '../../db/client'
import { mediaFiles, mediaStreams, mediaVersions } from '../../db/schema'
import { logger } from '../../lib/logger'
import { FFPROBE_BIN, detectTools, runTool, safeInputArg } from './tools'
import { canonicalLanguage, normalizeAudioCodec, normalizeVideoCodec } from './codecs'

/**
 * Media probing (ffprobe) and sidecar subtitle discovery.
 *
 * Results are stored in media_streams and summarised onto media_versions so the
 * decision engine works from real stream data instead of filename guesses. Probe
 * failure is never fatal: the file stays playable via the legacy direct-play path.
 */

const PROBE_TIMEOUT_MS = Number(process.env.HELIX_PROBE_TIMEOUT_MS ?? 20000)
const SIDECAR_EXTENSIONS = new Set(['.srt', '.vtt', '.ass', '.ssa'])

export interface ProbedStream {
  streamIndex: number | null
  kind: 'video' | 'audio' | 'subtitle'
  typeIndex: number
  codec: string | null
  language: string | null
  title: string | null
  channels: number | null
  width: number | null
  height: number | null
  bitRate: number | null
  isDefault: boolean
  isForced: boolean
  isHearingImpaired: boolean
  source: 'embedded' | 'sidecar'
  sidecarFilename: string | null
  hdrFormat: 'hdr10' | 'hlg' | 'dolby_vision' | null
  bitDepth: number | null
}

export interface ProbeSummary {
  status: 'ok' | 'failed' | 'unavailable'
  durationSeconds: number | null
  bitRate: number | null
  streams: ProbedStream[]
}

interface FfprobeJson {
  streams?: Array<{
    index?: number
    codec_type?: string
    codec_name?: string
    width?: number
    height?: number
    channels?: number
    bit_rate?: string
    disposition?: { default?: number; forced?: number; hearing_impaired?: number; attached_pic?: number }
    tags?: { language?: string; title?: string }
    color_transfer?: string
    pix_fmt?: string
    bits_per_raw_sample?: string | number
    side_data_list?: Array<{ side_data_type?: string }>
  }>
  format?: { duration?: string; bit_rate?: string }
}

function toInt(v: string | number | undefined): number | null {
  if (v === undefined || v === null) return null
  const n = typeof v === 'number' ? v : parseInt(v, 10)
  return Number.isFinite(n) ? n : null
}

type RawVideo = NonNullable<FfprobeJson['streams']>[number]

/** HDR classification from ffprobe fields. Dolby Vision wins (its base layer may itself be HDR10/HLG). */
export function hdrFormatOf(s: RawVideo): 'hdr10' | 'hlg' | 'dolby_vision' | null {
  if (s.side_data_list?.some((d) => /dolby vision/i.test(d.side_data_type ?? ''))) return 'dolby_vision'
  if (s.color_transfer === 'smpte2084') return 'hdr10'
  if (s.color_transfer === 'arib-std-b67') return 'hlg'
  return null
}

export function bitDepthOf(s: RawVideo): number | null {
  const raw = toInt(s.bits_per_raw_sample)
  if (raw && raw >= 8 && raw <= 16) return raw
  const m = /(?:p|le|be)(\d{2})/.exec(s.pix_fmt ?? '')
  if (m) return Number(m[1])
  return s.pix_fmt ? 8 : null
}

/** Parse ffprobe JSON into Helix stream records. Exported for unit tests. */
export function parseFfprobeOutput(json: FfprobeJson): Omit<ProbeSummary, 'status'> {
  const counters = { video: 0, audio: 0, subtitle: 0 }
  const streams: ProbedStream[] = []
  for (const s of json.streams ?? []) {
    const kind = s.codec_type
    if (kind !== 'video' && kind !== 'audio' && kind !== 'subtitle') continue
    // Embedded cover art is reported as a video stream — not playable video.
    if (kind === 'video' && s.disposition?.attached_pic === 1) continue
    const typeIndex = counters[kind]++
    streams.push({
      streamIndex: typeof s.index === 'number' ? s.index : null,
      kind,
      typeIndex,
      codec: kind === 'video' ? normalizeVideoCodec(s.codec_name) : kind === 'audio' ? normalizeAudioCodec(s.codec_name) : (s.codec_name ?? null),
      language: canonicalLanguage(s.tags?.language) ,
      title: s.tags?.title ? String(s.tags.title).slice(0, 200) : null,
      channels: kind === 'audio' ? toInt(s.channels) : null,
      width: kind === 'video' ? toInt(s.width) : null,
      height: kind === 'video' ? toInt(s.height) : null,
      bitRate: toInt(s.bit_rate),
      isDefault: s.disposition?.default === 1,
      isForced: s.disposition?.forced === 1,
      isHearingImpaired: s.disposition?.hearing_impaired === 1,
      source: 'embedded',
      sidecarFilename: null,
      hdrFormat: kind === 'video' ? hdrFormatOf(s) : null,
      bitDepth: kind === 'video' ? bitDepthOf(s) : null,
    })
  }
  const dur = json.format?.duration ? parseFloat(json.format.duration) : NaN
  return {
    durationSeconds: Number.isFinite(dur) && dur > 0 ? dur : null,
    bitRate: toInt(json.format?.bit_rate),
    streams,
  }
}

/**
 * Parse a sidecar subtitle filename relative to its media file.
 *   Movie (2020).srt            → language null
 *   Movie (2020).en.srt         → eng
 *   Movie (2020).eng.forced.srt → eng, forced
 *   Movie (2020).en.sdh.srt     → eng, hearing impaired
 * Returns null when the file does not belong to the media file.
 */
export function parseSidecarName(mediaFilename: string, candidate: string): { language: string | null; forced: boolean; hearingImpaired: boolean; codec: string } | null {
  const ext = extname(candidate).toLowerCase()
  if (!SIDECAR_EXTENSIONS.has(ext)) return null
  const mediaStem = mediaFilename.slice(0, mediaFilename.length - extname(mediaFilename).length)
  if (!candidate.startsWith(mediaStem)) return null
  const middle = candidate.slice(mediaStem.length, candidate.length - ext.length)
  if (middle !== '' && !middle.startsWith('.')) return null
  const tokens = middle.split('.').filter(Boolean).map((t) => t.toLowerCase())
  let language: string | null = null
  let forced = false
  let hearingImpaired = false
  for (const t of tokens) {
    if (t === 'forced' || t === 'foreign') forced = true
    else if (t === 'sdh' || t === 'cc' || t === 'hi') hearingImpaired = true
    else if (!language) language = canonicalLanguage(t)
  }
  const codec = ext === '.srt' ? 'subrip' : ext === '.vtt' ? 'webvtt' : 'ass'
  return { language, forced, hearingImpaired, codec }
}

async function discoverSidecars(filePath: string, startTypeIndex: number): Promise<ProbedStream[]> {
  const dir = dirname(filePath)
  const mediaFilename = basename(filePath)
  let entries: string[]
  try {
    entries = await fs.readdir(dir)
  } catch {
    return []
  }
  const out: ProbedStream[] = []
  let typeIndex = startTypeIndex
  for (const name of entries.sort()) {
    if (name === mediaFilename) continue
    const parsed = parseSidecarName(mediaFilename, name)
    if (!parsed) continue
    out.push({
      streamIndex: null, kind: 'subtitle', typeIndex: typeIndex++, codec: parsed.codec,
      language: parsed.language, title: null, channels: null, width: null, height: null, bitRate: null,
      isDefault: false, isForced: parsed.forced, isHearingImpaired: parsed.hearingImpaired,
      source: 'sidecar', sidecarFilename: name, hdrFormat: null, bitDepth: null,
    })
  }
  return out
}

export async function probeFile(filePath: string): Promise<ProbeSummary> {
  const tools = await detectTools()
  let summary: ProbeSummary
  if (!tools.ffprobe.available) {
    summary = { status: 'unavailable', durationSeconds: null, bitRate: null, streams: [] }
  } else {
    const res = await runTool(FFPROBE_BIN, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', safeInputArg(filePath)], PROBE_TIMEOUT_MS)
    if (!res.ok) {
      summary = { status: 'failed', durationSeconds: null, bitRate: null, streams: [] }
    } else {
      try {
        summary = { status: 'ok', ...parseFfprobeOutput(JSON.parse(res.stdout) as FfprobeJson) }
        if (summary.streams.length === 0) summary.status = 'failed'
      } catch {
        summary = { status: 'failed', durationSeconds: null, bitRate: null, streams: [] }
      }
    }
  }
  const subCount = summary.streams.filter((s) => s.kind === 'subtitle').length
  summary.streams.push(...await discoverSidecars(filePath, subCount))
  return summary
}

function qualityFromHeight(h: number | null): string | null {
  if (!h) return null
  if (h >= 2000) return '4K'
  if (h >= 1000) return '1080p'
  if (h >= 700) return '720p'
  if (h >= 460) return '480p'
  return 'SD'
}

/**
 * Probe a stored media file and persist the stream inventory. Idempotent: existing
 * stream rows for the file are replaced. Never throws.
 */
export async function probeAndStoreMediaFile(db: DrizzleDB, fileId: string): Promise<ProbeSummary | null> {
  try {
    const [file] = await db.select().from(mediaFiles).where(eq(mediaFiles.id, fileId)).limit(1)
    if (!file) return null
    const summary = await probeFile(file.path)
    const now = new Date().toISOString()
    db.transaction((tx) => {
      tx.delete(mediaStreams).where(eq(mediaStreams.media_file_id, file.id)).run()
      for (const s of summary.streams) {
        tx.insert(mediaStreams).values({
          id: crypto.randomUUID(), media_file_id: file.id, stream_index: s.streamIndex, kind: s.kind,
          type_index: s.typeIndex, codec: s.codec, language: s.language, title: s.title, channels: s.channels,
          width: s.width, height: s.height, bit_rate: s.bitRate, is_default: s.isDefault ? 1 : 0,
          is_forced: s.isForced ? 1 : 0, is_hearing_impaired: s.isHearingImpaired ? 1 : 0, source: s.source,
          sidecar_filename: s.sidecarFilename, hdr_format: s.hdrFormat, bit_depth: s.bitDepth, created_at: now,
        }).run()
      }
      tx.update(mediaFiles).set({ probed_at: Date.now(), probe_status: summary.status, bit_rate: summary.bitRate }).where(eq(mediaFiles.id, file.id)).run()
      if (summary.status === 'ok') {
        const video = summary.streams.find((s) => s.kind === 'video')
        const audio = summary.streams.find((s) => s.kind === 'audio')
        const versionUpdate: Partial<typeof mediaVersions.$inferInsert> = { updated_at: now }
        if (video?.codec) versionUpdate.video_codec = video.codec
        if (audio?.codec) versionUpdate.audio_codec = audio.codec
        if (video?.width) versionUpdate.resolution_width = video.width
        if (video?.height) {
          versionUpdate.resolution_height = video.height
          versionUpdate.quality_label = qualityFromHeight(video.height)
        }
        if (summary.durationSeconds) versionUpdate.duration_seconds = summary.durationSeconds
        tx.update(mediaVersions).set(versionUpdate).where(eq(mediaVersions.id, file.media_version_id)).run()
      }
    })
    return summary
  } catch (e) {
    logger.warn({ fileId, err: e instanceof Error ? e.message : String(e) }, '[probe] Probe failed')
    return null
  }
}

/**
 * Locate the video keyframe at or before `seconds`. Stream-copy conversions can only
 * start on a keyframe, so the player's timeline offset must be the keyframe time —
 * not the requested time — for seeking and resume to stay accurate. Returns the
 * requested time unchanged if it cannot be determined.
 */
export async function keyframeAtOrBefore(filePath: string, seconds: number): Promise<number> {
  if (seconds <= 0) return 0
  const tools = await detectTools()
  if (!tools.ffprobe.available) return seconds
  const res = await runTool(FFPROBE_BIN, [
    '-v', 'error', '-select_streams', 'v:0', '-skip_frame', 'nokey',
    '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', '-read_intervals', `${seconds.toFixed(3)}%+#1`,
    safeInputArg(filePath),
  ], 10000)
  if (!res.ok) return seconds
  const t = parseFloat(res.stdout.trim().split(/[\n,]/)[0])
  return Number.isFinite(t) && t >= 0 && t <= seconds + 0.001 ? t : seconds
}
