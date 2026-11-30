import { decidePlayback, type ClientProfile, type DecisionMedia, type DecisionStream, type PlaybackStrategy, type ServerProfile } from './decision'

/**
 * Format compatibility matrix, computed from the real decision engine (never hand-written),
 * so the documented matrix cannot drift from behaviour.
 */

export const MATRIX_CLIENTS: Record<string, ClientProfile> = {
  'Typical browser': { containers: ['mp4', 'webm'], videoCodecs: ['h264', 'vp9'], audioCodecs: ['aac', 'mp3', 'opus', 'vorbis'] },
  'Browser with HEVC (Safari-class)': { containers: ['mp4'], videoCodecs: ['h264', 'hevc'], audioCodecs: ['aac', 'mp3', 'ac3', 'eac3'] },
  'HDR-capable large screen': { containers: ['mp4', 'webm'], videoCodecs: ['h264', 'hevc', 'vp9', 'av1'], audioCodecs: ['aac', 'mp3', 'opus', 'ac3', 'eac3'], hdr: true },
}
export const MATRIX_SERVERS: Record<string, ServerProfile> = {
  'Full server': { canRemux: true, canTranscode: true, canTonemap: true },
  'No ffmpeg': { canRemux: false, canTranscode: false },
}
const CONTAINERS = ['mp4', 'mkv', 'webm', 'avi', 'ts']
const VIDEO = ['h264', 'hevc', 'vp9', 'av1', 'mpeg2', 'vc1']
const AUDIO = ['aac', 'ac3', 'dts', 'truehd', 'opus']

export interface MatrixRow { container: string; video: string; audio: string; hdr: boolean; client: string; server: string; strategy: PlaybackStrategy; tonemap: boolean }

function mediaFor(container: string, video: string, audio: string, hdr: boolean): DecisionMedia {
  const v: DecisionStream = { id: 'v', kind: 'video', typeIndex: 0, codec: video, language: null, title: null, channels: null, width: 1920, height: 1080, isDefault: true, isForced: false, isHearingImpaired: false, source: 'embedded', hdrFormat: hdr ? 'hdr10' : null }
  const a: DecisionStream = { id: 'a', kind: 'audio', typeIndex: 0, codec: audio, language: 'eng', title: null, channels: 2, width: null, height: null, isDefault: true, isForced: false, isHearingImpaired: false, source: 'embedded' }
  return { container, videoCodec: video, audioCodec: audio, width: 1920, height: 1080, durationSeconds: 600, probed: true, streams: [v, a] }
}

export function buildCompatibilityMatrix(): MatrixRow[] {
  const rows: MatrixRow[] = []
  for (const [client, cp] of Object.entries(MATRIX_CLIENTS)) {
    for (const [server, sp] of Object.entries(MATRIX_SERVERS)) {
      for (const container of CONTAINERS) for (const video of VIDEO) for (const audio of AUDIO) for (const hdr of [false, true]) {
        if (hdr && !['hevc', 'vp9', 'av1'].includes(video)) continue // HDR is only carried by these codecs here
        const d = decidePlayback(mediaFor(container, video, audio, hdr), cp, sp)
        rows.push({ container, video, audio, hdr, client, server, strategy: d.strategy, tonemap: d.tonemap })
      }
    }
  }
  return rows
}

/** Markdown summary: strategy counts per client on the full server, plus every non-direct example class. */
export function renderMatrixMarkdown(rows: MatrixRow[]): string {
  const out: string[] = ['| Client | Server | direct_play | remux | audio_transcode | transcode | unsupported | HDR→SDR |', '|---|---|---|---|---|---|---|---|']
  for (const client of Object.keys(MATRIX_CLIENTS)) for (const server of Object.keys(MATRIX_SERVERS)) {
    const r = rows.filter((x) => x.client === client && x.server === server)
    const n = (s: PlaybackStrategy) => r.filter((x) => x.strategy === s).length
    out.push(`| ${client} | ${server} | ${n('direct_play')} | ${n('remux')} | ${n('audio_transcode')} | ${n('transcode')} | ${n('unsupported')} | ${r.filter((x) => x.tonemap).length} |`)
  }
  return out.join('\n')
}
