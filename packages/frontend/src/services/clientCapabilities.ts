/**
 * Browser decoding capability detection.
 *
 * Asks the browser (canPlayType / MediaSource.isTypeSupported) which containers and
 * codecs it can decode, so the server can choose direct play over conversion only
 * when it will genuinely work. Nothing here identifies the user or device.
 */

export interface ClientProfile {
  containers: string[]
  videoCodecs: string[]
  audioCodecs: string[]
  maxHeight?: number | null
  /** The display and a decoder for an HDR codec are present (so HDR need not be tone-mapped). */
  hdr?: boolean
}

const VIDEO_PROBES: Array<[string, string]> = [
  ['h264', 'video/mp4; codecs="avc1.640028"'],
  ['hevc', 'video/mp4; codecs="hvc1.1.6.L120.90"'],
  ['vp9', 'video/webm; codecs="vp9"'],
  ['av1', 'video/mp4; codecs="av01.0.08M.08"'],
  ['vp8', 'video/webm; codecs="vp8"'],
]

const AUDIO_PROBES: Array<[string, string]> = [
  ['aac', 'audio/mp4; codecs="mp4a.40.2"'],
  ['mp3', 'audio/mpeg'],
  ['opus', 'audio/webm; codecs="opus"'],
  ['vorbis', 'audio/webm; codecs="vorbis"'],
  ['flac', 'audio/flac'],
  ['ac3', 'audio/mp4; codecs="ac-3"'],
  ['eac3', 'audio/mp4; codecs="ec-3"'],
]

const CONTAINER_PROBES: Array<[string, string]> = [
  ['mp4', 'video/mp4'],
  ['webm', 'video/webm'],
  ['mkv', 'video/x-matroska'],
  ['mov', 'video/quicktime'],
]

type Tester = (mime: string) => boolean

function defaultTester(): Tester | null {
  if (typeof document === 'undefined') return null
  const el = document.createElement('video')
  if (typeof el.canPlayType !== 'function') return null
  const ms = (globalThis as { MediaSource?: { isTypeSupported?: (t: string) => boolean } }).MediaSource
  return (mime: string) => {
    let verdict = ''
    try { verdict = el.canPlayType(mime) } catch { verdict = '' }
    if (verdict === 'probably' || verdict === 'maybe') return true
    try { return !!ms?.isTypeSupported?.(mime) } catch { return false }
  }
}

let cached: ClientProfile | null = null

/** Detect once per page load. Falls back to a conservative H.264/AAC/MP4 profile. */
function displayIsHdr(): boolean {
  try { return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(dynamic-range: high)').matches } catch { return false }
}

export function detectClientProfile(tester: Tester | null = defaultTester()): ClientProfile {
  if (cached && tester === null) return cached
  if (!tester) return { containers: ['mp4', 'webm'], videoCodecs: ['h264', 'vp9'], audioCodecs: ['aac', 'mp3', 'opus', 'vorbis'], maxHeight: null }
  const pick = (probes: Array<[string, string]>) => probes.filter(([, mime]) => tester(mime)).map(([name]) => name)
  const profile: ClientProfile = {
    containers: pick(CONTAINER_PROBES),
    videoCodecs: pick(VIDEO_PROBES),
    audioCodecs: pick(AUDIO_PROBES),
    maxHeight: null,
    hdr: false,
  }
  profile.hdr = displayIsHdr() && profile.videoCodecs.some((c) => c === 'hevc' || c === 'av1' || c === 'vp9')
  // A browser that reports nothing (e.g. jsdom) gets the conservative profile.
  if (profile.containers.length === 0) profile.containers = ['mp4']
  if (profile.videoCodecs.length === 0) profile.videoCodecs = ['h264']
  if (profile.audioCodecs.length === 0) profile.audioCodecs = ['aac']
  cached = profile
  return profile
}
