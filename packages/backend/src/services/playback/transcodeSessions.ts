import { spawn, type ChildProcess } from 'child_process'
import { FFMPEG_BIN, safeInputArg } from './tools'
import { MAX_CONCURRENT_TRANSCODES, videoEncoderArgs } from './serverCapabilities'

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
}

/** Build the ffmpeg argument vector. Exported for tests — never sent to clients. */
export function buildConversionArgs(r: ConversionRequest): string[] {
  const enc = r.mode === 'transcode' ? videoEncoderArgs(r.videoEncoder, r.targetHeight) : { pre: [], post: ['-c:v', 'copy'] }
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...enc.pre]
  if (r.startSeconds > 0) args.push('-ss', r.startSeconds.toFixed(3))
  args.push('-i', safeInputArg(r.inputPath))
  args.push('-map', '0:v:0?')
  args.push('-map', r.audioTrack !== null ? `0:a:${r.audioTrack}?` : '0:a:0?')
  args.push(...enc.post)
  if (r.mode === 'remux') args.push('-c:a', 'copy')
  else args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2')
  args.push('-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1',
    '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1')
  return args
}

interface LiveSession { proc: ChildProcess; key: string; startedAt: number }

const live = new Map<string, LiveSession>()

export function activeConversionCount(): number {
  return live.size
}

export class ConversionBusyError extends Error {}

export function startConversion(key: string, req: ConversionRequest): ChildProcess {
  const existing = live.get(key)
  if (existing) {
    existing.proc.kill('SIGKILL')
    live.delete(key)
  }
  if (live.size >= MAX_CONCURRENT_TRANSCODES) throw new ConversionBusyError('busy')
  const proc = spawn(FFMPEG_BIN, buildConversionArgs(req), { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
  const session: LiveSession = { proc, key, startedAt: Date.now() }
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
