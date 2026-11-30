/**
 * Codec / container name normalisation.
 *
 * Helix stores codecs from two sources: filename heuristics ("H.264", "DTS-HD") and
 * ffprobe ("h264", "dts"). The decision engine and browser capability profiles use
 * the canonical lowercase identifiers below.
 */

const VIDEO_ALIASES: Record<string, string> = {
  'h.264': 'h264', h264: 'h264', avc: 'h264', avc1: 'h264', x264: 'h264',
  'h.265': 'hevc', h265: 'hevc', hevc: 'hevc', x265: 'hevc', hvc1: 'hevc', hev1: 'hevc',
  vp9: 'vp9', vp8: 'vp8', av1: 'av1',
  mpeg4: 'mpeg4', mpeg2video: 'mpeg2', mpeg2: 'mpeg2', vc1: 'vc1', wmv3: 'vc1',
}

const AUDIO_ALIASES: Record<string, string> = {
  aac: 'aac', mp3: 'mp3', opus: 'opus', vorbis: 'vorbis', flac: 'flac',
  ac3: 'ac3', eac3: 'eac3', 'e-ac3': 'eac3', dts: 'dts', 'dts-hd': 'dts', truehd: 'truehd',
  alac: 'alac', mp2: 'mp2',
}

export function normalizeVideoCodec(codec: string | null | undefined): string | null {
  if (!codec) return null
  const key = codec.trim().toLowerCase()
  return VIDEO_ALIASES[key] ?? key
}

export function normalizeAudioCodec(codec: string | null | undefined): string | null {
  if (!codec) return null
  const key = codec.trim().toLowerCase()
  if (key.startsWith('pcm_')) return 'pcm'
  return AUDIO_ALIASES[key] ?? key
}

export function normalizeContainer(container: string | null | undefined): string | null {
  if (!container) return null
  const key = container.trim().toLowerCase().replace(/^\./, '')
  if (key === 'm4v') return 'mp4'
  if (key === 'matroska') return 'mkv'
  return key
}

/** Subtitle codecs Helix can convert to WebVTT for browser delivery. */
export const TEXT_SUBTITLE_CODECS = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'vtt', 'mov_text', 'text'])

export function isTextSubtitleCodec(codec: string | null | undefined): boolean {
  return !!codec && TEXT_SUBTITLE_CODECS.has(codec.toLowerCase())
}

/** Bitmap subtitle codecs: cannot become WebVTT, so they can only be burned into the video. */
export const IMAGE_SUBTITLE_CODECS = new Set(['hdmv_pgs_subtitle', 'pgssub', 'dvd_subtitle', 'dvdsub', 'dvb_subtitle', 'dvbsub', 'xsub'])

export function isImageSubtitleCodec(codec: string | null | undefined): boolean {
  return !!codec && IMAGE_SUBTITLE_CODECS.has(codec.toLowerCase())
}

/** Audio codecs that may be stream-copied into fragmented MP4 for remux delivery. */
export const MP4_COPYABLE_AUDIO = new Set(['aac', 'mp3', 'opus', 'flac', 'ac3', 'eac3', 'alac'])
/** Video codecs that may be stream-copied into fragmented MP4. */
export const MP4_COPYABLE_VIDEO = new Set(['h264', 'hevc', 'av1', 'vp9', 'mpeg4'])

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English', eng: 'English', fr: 'French', fre: 'French', fra: 'French',
  de: 'German', ger: 'German', deu: 'German', es: 'Spanish', spa: 'Spanish',
  it: 'Italian', ita: 'Italian', ja: 'Japanese', jpn: 'Japanese', ko: 'Korean', kor: 'Korean',
  zh: 'Chinese', chi: 'Chinese', zho: 'Chinese', pt: 'Portuguese', por: 'Portuguese',
  ru: 'Russian', rus: 'Russian', nl: 'Dutch', dut: 'Dutch', nld: 'Dutch', sv: 'Swedish', swe: 'Swedish',
  no: 'Norwegian', nor: 'Norwegian', da: 'Danish', dan: 'Danish', fi: 'Finnish', fin: 'Finnish',
  pl: 'Polish', pol: 'Polish', tr: 'Turkish', tur: 'Turkish', ar: 'Arabic', ara: 'Arabic',
  hi: 'Hindi', hin: 'Hindi', he: 'Hebrew', heb: 'Hebrew', cs: 'Czech', cze: 'Czech', ces: 'Czech',
  el: 'Greek', gre: 'Greek', ell: 'Greek', hu: 'Hungarian', hun: 'Hungarian', th: 'Thai', tha: 'Thai',
}

const TWO_TO_THREE: Record<string, string> = {
  en: 'eng', fr: 'fra', de: 'deu', es: 'spa', it: 'ita', ja: 'jpn', ko: 'kor', zh: 'zho', pt: 'por',
  ru: 'rus', nl: 'nld', sv: 'swe', no: 'nor', da: 'dan', fi: 'fin', pl: 'pol', tr: 'tur', ar: 'ara',
  hi: 'hin', he: 'heb', cs: 'ces', el: 'ell', hu: 'hun', th: 'tha',
}
const BIB_TO_TERM: Record<string, string> = { fre: 'fra', ger: 'deu', chi: 'zho', dut: 'nld', cze: 'ces', gre: 'ell' }

/** Canonical ISO 639-2/T code for comparisons ("en" / "eng" / "English" → "eng"). */
export function canonicalLanguage(lang: string | null | undefined): string | null {
  if (!lang) return null
  const key = lang.trim().toLowerCase()
  if (!key || key === 'und' || key === 'unknown') return null
  if (TWO_TO_THREE[key]) return TWO_TO_THREE[key]
  if (BIB_TO_TERM[key]) return BIB_TO_TERM[key]
  if (/^[a-z]{3}$/.test(key)) return key
  const byName = Object.entries(LANGUAGE_NAMES).find(([code, name]) => code.length === 3 && name.toLowerCase() === key)
  return byName ? (BIB_TO_TERM[byName[0]] ?? byName[0]) : null
}

export function languageLabel(lang: string | null | undefined): string {
  if (!lang) return 'Unknown language'
  return LANGUAGE_NAMES[lang.toLowerCase()] ?? lang.toUpperCase()
}

export function channelLabel(channels: number | null | undefined): string | null {
  if (!channels) return null
  if (channels === 1) return 'Mono'
  if (channels === 2) return 'Stereo'
  if (channels === 6) return '5.1'
  if (channels === 8) return '7.1'
  return `${channels} ch`
}
