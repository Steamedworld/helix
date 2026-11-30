import { promises as fs } from 'fs'
import { basename, dirname, extname, join } from 'path'
import { FFMPEG_BIN, detectTools, runTool, safeInputArg } from './tools'
import { isTextSubtitleCodec } from './codecs'

/**
 * Subtitle delivery as WebVTT.
 *
 * Embedded text subtitles are extracted with ffmpeg; sidecar files are read only from
 * the media file's own directory and only by their stored bare filename. Image-based
 * subtitles (PGS, VobSub) are reported as unsupported rather than burned in.
 */

const SIDECAR_EXTS = new Set(['.srt', '.vtt', '.ass', '.ssa'])
const MAX_SUBTITLE_BYTES = 8 * 1024 * 1024
const cache = new Map<string, string>()
const CACHE_LIMIT = 64

function remember(key: string, vtt: string) {
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string)
  cache.set(key, vtt)
}

export class SubtitleError extends Error {
  constructor(public readonly code: 'unsupported_format' | 'not_found' | 'conversion_failed' | 'unsafe_path', message: string) {
    super(message)
  }
}

/** Resolve a sidecar's stored bare filename against the media directory, refusing anything else. */
export async function resolveSidecarPath(mediaPath: string, sidecarFilename: string): Promise<string> {
  if (
    !sidecarFilename ||
    sidecarFilename !== basename(sidecarFilename) ||
    sidecarFilename.includes('\0') ||
    sidecarFilename === '.' || sidecarFilename === '..' ||
    !SIDECAR_EXTS.has(extname(sidecarFilename).toLowerCase())
  ) {
    throw new SubtitleError('unsafe_path', 'Subtitle file is not available')
  }
  const dir = dirname(mediaPath)
  const candidate = join(dir, sidecarFilename)
  let realDir: string
  let realCandidate: string
  try {
    realDir = await fs.realpath(dir)
    realCandidate = await fs.realpath(candidate)
  } catch {
    throw new SubtitleError('not_found', 'Subtitle file is not available')
  }
  // The resolved file (after following symlinks) must sit directly in the media
  // file's own directory — a symlink pointing elsewhere is refused.
  if (dirname(realCandidate) !== realDir) {
    throw new SubtitleError('unsafe_path', 'Subtitle file is not available')
  }
  return realCandidate
}

function pad(n: number, w = 2) { return String(n).padStart(w, '0') }

function formatVttTime(totalMs: number): string {
  const ms = Math.max(0, Math.round(totalMs))
  const h = Math.floor(ms / 3600000)
  const m = Math.floor((ms % 3600000) / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`
}

function parseTime(t: string): number | null {
  const m = t.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/)
  if (!m) return null
  const h = m[1] ? parseInt(m[1], 10) : 0
  return ((h * 60 + parseInt(m[2], 10)) * 60 + parseInt(m[3], 10)) * 1000 + parseInt(m[4].padEnd(3, '0'), 10)
}

/** Minimal SubRip → WebVTT conversion (no ffmpeg required for .srt sidecars). */
export function srtToVtt(srt: string): string {
  const blocks = srt.replace(/\r/g, '').replace(/^\uFEFF/, '').split(/\n\s*\n/)
  const out: string[] = ['WEBVTT', '']
  for (const block of blocks) {
    const lines = block.split('\n').filter((l, i, a) => !(i === 0 && /^\d+$/.test(l.trim()) && a.length > 1))
    const timingIdx = lines.findIndex((l) => l.includes('-->'))
    if (timingIdx < 0) continue
    const [a, b] = lines[timingIdx].split('-->')
    const start = parseTime(a)
    const end = parseTime(b.trim().split(/\s+/)[0])
    if (start === null || end === null) continue
    const text = lines.slice(timingIdx + 1).join('\n').trim()
    if (!text) continue
    out.push(`${formatVttTime(start)} --> ${formatVttTime(end)}`, text, '')
  }
  return out.join('\n')
}

/**
 * Shift every cue by -offsetSeconds (for players whose timeline restarts at a seek
 * offset). Cues that end before the offset are dropped.
 */
export function shiftVtt(vtt: string, offsetSeconds: number): string {
  if (!offsetSeconds) return vtt
  const offMs = offsetSeconds * 1000
  const blocks = vtt.replace(/\r/g, '').split(/\n\s*\n/)
  const out: string[] = []
  for (const block of blocks) {
    const lines = block.split('\n')
    const ti = lines.findIndex((l) => l.includes('-->'))
    if (ti < 0) { out.push(block); continue }
    const [a, rest] = lines[ti].split('-->')
    const [bRaw, ...settings] = rest.trim().split(/\s+/)
    const start = parseTime(a)
    const end = parseTime(bRaw)
    if (start === null || end === null) continue
    if (end - offMs <= 0) continue
    lines[ti] = `${formatVttTime(start - offMs)} --> ${formatVttTime(end - offMs)}${settings.length ? ' ' + settings.join(' ') : ''}`
    out.push(lines.join('\n'))
  }
  return out.join('\n\n') + '\n'
}

async function ffmpegToVtt(args: string[]): Promise<string> {
  const tools = await detectTools()
  if (!tools.ffmpeg.available) throw new SubtitleError('conversion_failed', 'Subtitle conversion is not available on this Home')
  const res = await runTool(FFMPEG_BIN, ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args, '-f', 'webvtt', 'pipe:1'], 60000, MAX_SUBTITLE_BYTES)
  if (!res.ok || !res.stdout.startsWith('WEBVTT')) throw new SubtitleError('conversion_failed', 'Subtitle could not be converted')
  return res.stdout
}

export interface SubtitleStreamRef {
  id: string
  codec: string | null
  source: 'embedded' | 'sidecar'
  streamIndex: number | null
  sidecarFilename: string | null
}

export async function loadSubtitleAsVtt(mediaPath: string, stream: SubtitleStreamRef): Promise<string> {
  if (!isTextSubtitleCodec(stream.codec)) {
    throw new SubtitleError('unsupported_format', 'This subtitle format is image-based and cannot be shown in the browser')
  }
  const cached = cache.get(stream.id)
  if (cached) return cached
  let vtt: string
  if (stream.source === 'sidecar') {
    const p = await resolveSidecarPath(mediaPath, stream.sidecarFilename ?? '')
    const stat = await fs.stat(p)
    if (stat.size > MAX_SUBTITLE_BYTES) throw new SubtitleError('conversion_failed', 'Subtitle file is too large')
    const ext = extname(p).toLowerCase()
    if (ext === '.vtt') vtt = await fs.readFile(p, 'utf8')
    else if (ext === '.srt') vtt = srtToVtt(await fs.readFile(p, 'utf8'))
    else vtt = await ffmpegToVtt(['-i', safeInputArg(p)])
  } else {
    if (stream.streamIndex === null) throw new SubtitleError('not_found', 'Subtitle track not found')
    vtt = await ffmpegToVtt(['-i', safeInputArg(mediaPath), '-map', `0:${stream.streamIndex}`])
  }
  remember(stream.id, vtt)
  return vtt
}
