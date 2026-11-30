import { existsSync, readdirSync, readFileSync } from 'fs'
import { FFMPEG_BIN, detectTools, runTool } from './tools'

/**
 * Server playback capability report and hardware-acceleration readiness.
 *
 * Three distinct levels are reported and never conflated:
 *   compiled  — the ffmpeg build contains the encoder
 *   detected  — a matching device node / driver interface is present on this host
 *   qualified — an operator-triggered test encode actually succeeded on this host
 *
 * Helix never installs or modifies GPU drivers. Hardware encoders are only used for
 * transcoding after they have been qualified in this process (or explicitly opted
 * into by the operator via HELIX_HWACCEL=<kind> after their own verification);
 * otherwise the software encoder (libx264) is used.
 */

export type HwAccelKind = 'vaapi' | 'qsv' | 'nvenc' | 'amf'

export type QualificationState = 'not_run' | 'passed' | 'failed'

export interface HwAccelReport {
  kind: HwAccelKind
  label: string
  encoder: string
  compiled: boolean
  devicePresent: boolean
  detected: boolean
  qualification: QualificationState
  qualifiedAt: string | null
  failureCode: string | null
}

export interface ServerPlaybackCapabilities {
  ffmpeg: { available: boolean; version: string | null }
  ffprobe: { available: boolean; version: string | null }
  software: { h264Encoder: boolean; aacEncoder: boolean; qualification: QualificationState; qualifiedAt: string | null }
  hardware: HwAccelReport[]
  activeVideoEncoder: string | null
  canRemux: boolean
  canTranscode: boolean
  maxConcurrentTranscodes: number
}

const HW_DEFS: Array<{ kind: HwAccelKind; label: string; encoder: string }> = [
  { kind: 'vaapi', label: 'Intel / AMD VA-API', encoder: 'h264_vaapi' },
  { kind: 'qsv', label: 'Intel Quick Sync Video', encoder: 'h264_qsv' },
  { kind: 'nvenc', label: 'NVIDIA NVENC', encoder: 'h264_nvenc' },
  { kind: 'amf', label: 'AMD AMF', encoder: 'h264_amf' },
]

export const MAX_CONCURRENT_TRANSCODES = Math.max(1, Number(process.env.HELIX_MAX_TRANSCODES ?? 2))

function renderNodes(): string[] {
  try {
    return readdirSync('/dev/dri').filter((n) => n.startsWith('renderD')).map((n) => `/dev/dri/${n}`)
  } catch {
    return []
  }
}

function drmVendors(): Set<string> {
  const vendors = new Set<string>()
  try {
    for (const n of readdirSync('/sys/class/drm')) {
      if (!n.startsWith('renderD')) continue
      try {
        vendors.add(readFileSync(`/sys/class/drm/${n}/device/vendor`, 'utf8').trim().toLowerCase())
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  return vendors
}

function devicePresentFor(kind: HwAccelKind): boolean {
  const nodes = renderNodes()
  const vendors = drmVendors()
  switch (kind) {
    case 'vaapi': return nodes.length > 0
    case 'qsv': return nodes.length > 0 && (vendors.size === 0 || vendors.has('0x8086'))
    case 'amf': return nodes.length > 0 && vendors.has('0x1002')
    case 'nvenc': return existsSync('/dev/nvidia0') || existsSync('/dev/nvidiactl')
  }
}

const qualificationState = new Map<string, { state: QualificationState; at: string | null; failureCode: string | null }>()

let encoderListCache: Set<string> | null = null

async function compiledEncoders(): Promise<Set<string>> {
  if (encoderListCache) return encoderListCache
  const tools = await detectTools()
  if (!tools.ffmpeg.available) return new Set()
  const res = await runTool(FFMPEG_BIN, ['-hide_banner', '-encoders'], 10000)
  const set = new Set<string>()
  if (res.ok) {
    for (const line of res.stdout.split('\n')) {
      const m = line.match(/^\s*[VAS][A-Z.]{5}\s+(\S+)/)
      if (m) set.add(m[1])
    }
  }
  encoderListCache = set
  return set
}

function operatorForcedHw(): HwAccelKind | null {
  const v = (process.env.HELIX_HWACCEL ?? '').trim().toLowerCase()
  return (['vaapi', 'qsv', 'nvenc', 'amf'] as const).find((k) => k === v) ?? null
}

export async function getServerPlaybackCapabilities(): Promise<ServerPlaybackCapabilities> {
  const tools = await detectTools()
  const encoders = await compiledEncoders()
  const hardware: HwAccelReport[] = HW_DEFS.map((d) => {
    const compiled = encoders.has(d.encoder)
    const devicePresent = devicePresentFor(d.kind)
    const q = qualificationState.get(d.kind)
    return {
      ...d, compiled, devicePresent, detected: compiled && devicePresent,
      qualification: q?.state ?? 'not_run', qualifiedAt: q?.at ?? null, failureCode: q?.failureCode ?? null,
    }
  })
  const sw = qualificationState.get('software')
  const h264 = encoders.has('libx264')
  const aac = encoders.has('aac')
  const forced = operatorForcedHw()
  const qualifiedHw = hardware.find((h) => h.qualification === 'passed')
  const activeVideoEncoder = !tools.ffmpeg.available
    ? null
    : forced
      ? HW_DEFS.find((d) => d.kind === forced)!.encoder
      : qualifiedHw?.encoder ?? (h264 ? 'libx264' : null)
  return {
    ffmpeg: tools.ffmpeg,
    ffprobe: tools.ffprobe,
    software: { h264Encoder: h264, aacEncoder: aac, qualification: sw?.state ?? 'not_run', qualifiedAt: sw?.at ?? null },
    hardware,
    activeVideoEncoder,
    canRemux: tools.ffmpeg.available,
    canTranscode: tools.ffmpeg.available && activeVideoEncoder !== null && aac,
    maxConcurrentTranscodes: MAX_CONCURRENT_TRANSCODES,
  }
}

/** ffmpeg encoder arguments for a video encoder at a target height. */
export function videoEncoderArgs(encoder: string, targetHeight: number | null): { pre: string[]; post: string[] } {
  const scale = targetHeight ? targetHeight : null
  switch (encoder) {
    case 'h264_vaapi': {
      const node = renderNodes()[0] ?? '/dev/dri/renderD128'
      return {
        pre: ['-vaapi_device', node],
        post: ['-vf', scale ? `format=nv12,hwupload,scale_vaapi=w=-2:h=${scale}` : 'format=nv12,hwupload', '-c:v', 'h264_vaapi', '-qp', '23'],
      }
    }
    case 'h264_qsv':
      return { pre: [], post: [...(scale ? ['-vf', `scale=-2:${scale}`] : []), '-c:v', 'h264_qsv', '-global_quality', '23'] }
    case 'h264_nvenc':
      return { pre: [], post: [...(scale ? ['-vf', `scale=-2:${scale}`] : []), '-c:v', 'h264_nvenc', '-preset', 'p4', '-cq', '23'] }
    case 'h264_amf':
      return { pre: [], post: [...(scale ? ['-vf', `scale=-2:${scale}`] : []), '-c:v', 'h264_amf', '-quality', 'balanced'] }
    default:
      return {
        pre: [],
        post: [...(scale ? ['-vf', `scale=-2:${scale}`] : []), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-profile:v', 'high'],
      }
  }
}

/**
 * Run a one-second synthetic test encode for the software encoder and every hardware
 * path whose encoder is compiled in. Results are held in memory for this process.
 * Uses generated test frames only — never library media.
 */
export async function qualifyEncoders(): Promise<ServerPlaybackCapabilities> {
  const tools = await detectTools()
  const encoders = await compiledEncoders()
  const targets: Array<{ key: string; encoder: string }> = []
  if (encoders.has('libx264')) targets.push({ key: 'software', encoder: 'libx264' })
  for (const d of HW_DEFS) if (encoders.has(d.encoder)) targets.push({ key: d.kind, encoder: d.encoder })
  for (const t of targets) {
    if (!tools.ffmpeg.available) break
    const enc = videoEncoderArgs(t.encoder, 240)
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...enc.pre,
      '-f', 'lavfi', '-i', 'testsrc2=size=426x240:rate=25', '-t', '1', ...enc.post, '-f', 'null', '-']
    const res = await runTool(FFMPEG_BIN, args, 20000)
    qualificationState.set(t.key, {
      state: res.ok ? 'passed' : 'failed',
      at: new Date().toISOString(),
      failureCode: res.ok ? null : res.timedOut ? 'timeout' : 'encode_failed',
    })
  }
  return getServerPlaybackCapabilities()
}

/** Test hook. */
export function resetCapabilityState(): void {
  qualificationState.clear()
  encoderListCache = null
}
