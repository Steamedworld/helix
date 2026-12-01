import { spawn, type ChildProcess } from 'child_process'
import { FFMPEG_BIN, safeInputArg } from './tools'
import { MAX_CONCURRENT_TRANSCODES, MAX_TRANSCODES_PER_USER, TONEMAP_FILTERS, videoEncoderArgs } from './serverCapabilities'

/**
 * Live ffmpeg conversion sessions (remux / audio transcode / transcode).
 *
 * - Bounded concurrency (HELIX_MAX_TRANSCODES, default 2) protects the host.
 * - One live session per (user, file): a seek or track change replaces the previous
 *   process instead of stacking a second one.
 * - Processes are killed when the client disconnects.
 * - Output is fragmented MP4 on stdout; nothing is written to disk.
 */

export type ConversionMode = 'remux' | 'audio' | 'transcode'

export interface ConversionRequest {
  inputPath: string
  mode: ConversionMode
  audioTrack: number | null
  targetHeight: number | null
  startSeconds: number
  videoEncoder: string
  /** HDR → SDR tone mapping (transcode mode only). */
  tonemap?: boolean
  /** Bitmap subtitle (type index) to draw into the picture (transcode mode only). */
  burnSubtitle?: number | null
}

/** Build the ffmpeg argument vector. Exported for tests — never sent to clients. */
export function buildConversionArgs(r: ConversionRequest): string[] {
  const transcode = r.mode === 'transcode'
  const burn = transcode && typeof r.burnSubtitle === 'number' && Number.isInteger(r.burnSubtitle) && r.burnSubtitle >= 0 && r.burnSubtitle < 64 ? r.burnSubtitle : null
  const tonemap = transcode && r.tonemap === true
  // With burn-in the tone-mapping happens inside the complex graph (before the overlay); otherwise it is a plain -vf prefix.
  const enc = transcode ? videoEncoderArgs(r.videoEncoder, r.targetHeight, { prefilters: burn === null && tonemap ? TONEMAP_FILTERS : [] }) : { pre: [], post: ['-c:v', 'copy'], filters: [], codec: ['-c:v', 'copy'] }
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...enc.pre]
  if (r.startSeconds > 0) args.push('-ss', r.startSeconds.toFixed(3))
  args.push('-i', safeInputArg(r.inputPath))
  if (burn !== null) {
    const graph = [
      `[0:v:0]${tonemap ? TONEMAP_FILTERS.join(',') : 'null'}[v0]`,
      // When the subtitle stream ends, pass the picture through: repeating the last overlay frame past the end
      // makes ffmpeg 8's MP4 muxer fail the whole conversion.
      `[v0][0:s:${burn}]overlay=format=auto:eof_action=pass:repeatlast=0[v1]`,
      `[v1]${enc.filters.length ? enc.filters.join(',') : 'null'}[v]`,
    ].join(';')
    args.push('-filter_complex', graph, '-map', '[v]', ...enc.codec)
  } else {
    args.push('-map', '0:v:0?')
  }
  args.push('-map', r.audioTrack !== null ? `0:a:${r.audioTrack}?` : '0:a:0?')
  if (burn === null) args.push(...enc.post)
  if (r.mode === 'remux') args.push('-c:a', 'copy')
  else args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2')
  args.push('-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1',
    '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1')
  return args
}

interface LiveSession { proc: ChildProcess; key: string; startedAt: number; mode: ConversionMode; tonemap: boolean; burnIn: boolean }

const live = new Map<string, LiveSession>()

export function activeConversionCount(): number {
  return live.size
}

export class ConversionBusyError extends Error {
  constructor(readonly scope: 'server' | 'user' = 'server') { super('busy') }
}

const userOf = (key: string) => key.split(':')[0]

/** Operator view of conversion load. Never exposes viewers, files or paths. */
export function conversionDiagnostics() {
  const now = Date.now()
  return {
    active: live.size,
    max: MAX_CONCURRENT_TRANSCODES,
    perUserMax: MAX_TRANSCODES_PER_USER,
    sessions: [...live.values()].map((s) => ({ mode: s.mode, ageSeconds: Math.round((now - s.startedAt) / 1000), tonemap: s.tonemap, burnIn: s.burnIn })),
    rejectedBusy: rejected.server, rejectedPerUser: rejected.user,
  }
}
const rejected = { server: 0, user: 0 }
export function resetConversionDiagnostics(): void { rejected.server = 0; rejected.user = 0 }

export function startConversion(key: string, req: ConversionRequest): ChildProcess {
  const existing = live.get(key)
  if (existing) {
    existing.proc.kill('SIGKILL')
    live.delete(key)
  }
  // A viewer replacing their own session never counts against themselves; a new one is capped per viewer
  // so no one viewer can hold every slot.
  const heavy = req.mode !== 'remux'
  if (heavy && [...live.values()].filter((s) => s.mode !== 'remux' && userOf(s.key) === userOf(key)).length >= MAX_TRANSCODES_PER_USER) { rejected.user++; throw new ConversionBusyError('user') }
  if (live.size >= MAX_CONCURRENT_TRANSCODES) { rejected.server++; throw new ConversionBusyError('server') }
  const proc = spawn(FFMPEG_BIN, buildConversionArgs(req), { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
  const session: LiveSession = { proc, key, startedAt: Date.now(), mode: req.mode, tonemap: req.tonemap === true, burnIn: typeof req.burnSubtitle === 'number' }
  live.set(key, session)
  const cleanup = () => {
    if (live.get(key) === session) live.delete(key)
  }
  proc.on('exit', cleanup)
  proc.on('error', cleanup)
  return proc
}

export function stopAllConversions(): void {
  for (const s of live.values()) s.proc.kill('SIGKILL')
  live.clear()
}
