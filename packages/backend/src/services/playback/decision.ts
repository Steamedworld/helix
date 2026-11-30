import {
  MP4_COPYABLE_AUDIO, MP4_COPYABLE_VIDEO, canonicalLanguage, channelLabel, isTextSubtitleCodec,
  isImageSubtitleCodec, languageLabel, normalizeAudioCodec, normalizeContainer, normalizeVideoCodec,
} from './codecs'

/**
 * Helix playback decision engine — a pure function.
 *
 * Given what the media is (container, streams), what the client can decode, what the
 * server can do, and the viewer's preferences/selections, choose ONE strategy:
 *
 *   direct_play      — the browser plays the original file (byte-range stream)
 *   remux            — streams copied into fragmented MP4 (container / track change)
 *   audio_transcode  — video copied, selected audio converted to AAC stereo
 *   transcode        — video (and audio) re-encoded, optionally downscaled
 *   unsupported      — no safe way to play on this client with this server
 *
 * The result carries machine-readable reason codes plus a plain-language explanation
 * that is safe for any viewer: it never contains paths, credentials or command lines.
 */

export type PlaybackStrategy = 'direct_play' | 'remux' | 'audio_transcode' | 'transcode' | 'unsupported'

export type DecisionReason =
  | 'compatible'
  | 'not_probed'
  | 'codec_unknown_assumed_compatible'
  | 'container_unsupported'
  | 'video_codec_unsupported'
  | 'audio_codec_unsupported'
  | 'audio_track_selected'
  | 'quality_limit'
  | 'client_resolution_limit'
  | 'server_ffmpeg_unavailable'
  | 'server_transcode_unavailable'
  | 'no_playable_streams'
  | 'video_not_copyable'
  | 'audio_not_copyable'
  | 'hdr_tonemap'
  | 'hdr_tonemap_unavailable'
  | 'hdr_not_converted'
  | 'subtitle_burn_in'

export type HdrFormat = 'hdr10' | 'hlg' | 'dolby_vision'
export type SubtitleMode = 'off' | 'auto' | 'always' | 'forced_only'
export type QualityPreference = 'original' | '2160p' | '1080p' | '720p' | '480p'

export const QUALITY_HEIGHTS: Record<Exclude<QualityPreference, 'original'>, number> = {
  '2160p': 2160, '1080p': 1080, '720p': 720, '480p': 480,
}

export interface DecisionStream {
  id: string
  kind: 'video' | 'audio' | 'subtitle'
  typeIndex: number
  codec: string | null
  language: string | null
  title: string | null
  channels: number | null
  width: number | null
  height: number | null
  isDefault: boolean
  isForced: boolean
  isHearingImpaired: boolean
  source: 'embedded' | 'sidecar'
  hdrFormat?: HdrFormat | null
}

export interface DecisionMedia {
  container: string | null
  videoCodec: string | null
  audioCodec: string | null
  width: number | null
  height: number | null
  durationSeconds: number | null
  probed: boolean
  streams: DecisionStream[]
}

export interface ClientProfile {
  containers: string[]
  videoCodecs: string[]
  audioCodecs: string[]
  maxHeight?: number | null
  /** The client can present HDR (PQ/HLG) video. Browsers are assumed SDR unless they say so. */
  hdr?: boolean
}

export interface ServerProfile {
  canRemux: boolean
  canTranscode: boolean
  /** ffmpeg has zscale + tonemap; otherwise HDR→SDR conversion would look washed out. */
  canTonemap?: boolean
}

export interface DecisionRequest {
  audioTrack?: number | null
  /** Subtitle track id, 'off', or undefined (use preferences). */
  subtitleTrack?: string | null
  quality?: QualityPreference | null
  preferences?: {
    audioLanguage?: string | null
    subtitleLanguage?: string | null
    subtitleMode?: SubtitleMode | null
    playbackQuality?: QualityPreference | null
  }
}

export interface TrackOption {
  id: string
  typeIndex: number
  label: string
  language: string | null
  codec: string | null
  isDefault: boolean
  isForced: boolean
  deliverable: boolean
  /** Bitmap subtitle that Helix can burn into the video (needs conversion on the server). */
  burnIn?: boolean
}

export interface PlaybackDecision {
  strategy: PlaybackStrategy
  reasons: DecisionReason[]
  explanation: string
  videoAction: 'direct' | 'copy' | 'transcode' | 'none'
  audioAction: 'direct' | 'copy' | 'transcode' | 'none'
  audioTrack: number | null
  targetHeight: number | null
  subtitle: { id: string; label: string; forced: boolean } | null
  subtitleNotice: 'subtitle_format_unsupported' | null
  /** Bitmap subtitle (PGS/VobSub) rendered into the picture; not available as a separate track. */
  burnSubtitle: { id: string; typeIndex: number; label: string } | null
  hdr: HdrFormat | null
  tonemap: boolean
  audioTracks: TrackOption[]
  subtitleTracks: TrackOption[]
  quality: QualityPreference
}

/** Conservative default browser profile when the client sends none. */
export const DEFAULT_CLIENT_PROFILE: ClientProfile = {
  containers: ['mp4', 'webm'],
  videoCodecs: ['h264', 'vp9'],
  audioCodecs: ['aac', 'mp3', 'opus', 'vorbis'],
  maxHeight: null,
}

function audioLabel(s: DecisionStream): string {
  const parts = [languageLabel(s.language)]
  const ch = channelLabel(s.channels)
  if (s.codec) parts.push(s.codec.toUpperCase())
  if (ch) parts.push(ch)
  const base = parts.join(' · ')
  return s.title ? `${base} — ${s.title}` : base
}

function subtitleLabel(s: DecisionStream): string {
  const flags: string[] = []
  if (s.isForced) flags.push('Forced')
  if (s.isHearingImpaired) flags.push('SDH')
  if (s.source === 'sidecar') flags.push('External')
  const base = languageLabel(s.language) + (flags.length ? ` (${flags.join(', ')})` : '')
  return s.title ? `${base} — ${s.title}` : base
}

function pickAudio(audio: DecisionStream[], req: DecisionRequest): DecisionStream | null {
  if (audio.length === 0) return null
  if (typeof req.audioTrack === 'number') {
    const explicit = audio.find((a) => a.typeIndex === req.audioTrack)
    if (explicit) return explicit
  }
  const pref = canonicalLanguage(req.preferences?.audioLanguage)
  if (pref) {
    const inLang = audio.filter((a) => a.language === pref)
    if (inLang.length) return inLang.find((a) => a.isDefault) ?? inLang[0]
  }
  return audio.find((a) => a.isDefault) ?? audio[0]
}

function pickSubtitle(subs: DecisionStream[], audio: DecisionStream | null, req: DecisionRequest): DecisionStream | null {
  if (req.subtitleTrack === 'off') return null
  if (req.subtitleTrack) return subs.find((s) => s.id === req.subtitleTrack) ?? null
  const mode: SubtitleMode = req.preferences?.subtitleMode ?? 'auto'
  if (mode === 'off' || subs.length === 0) return null
  const subLang = canonicalLanguage(req.preferences?.subtitleLanguage) ?? canonicalLanguage(req.preferences?.audioLanguage)
  const audioLang = audio?.language ?? null
  const forcedFor = (lang: string | null) => subs.find((s) => s.isForced && (!lang || s.language === lang || !s.language))
  if (mode === 'forced_only') return forcedFor(audioLang) ?? null
  const full = (lang: string | null) => subs.filter((s) => !s.isForced && lang && s.language === lang)
  if (mode === 'always') {
    const c = full(subLang)
    return c.find((s) => !s.isHearingImpaired) ?? c[0] ?? forcedFor(audioLang) ?? null
  }
  // auto: forced subtitles for the spoken language; full subtitles only when the
  // spoken language is not the viewer's language.
  const forced = forcedFor(audioLang)
  if (forced) return forced
  if (subLang && audioLang && audioLang !== subLang) {
    const c = full(subLang)
    return c.find((s) => !s.isHearingImpaired) ?? c[0] ?? null
  }
  return null
}

function explain(strategy: PlaybackStrategy, reasons: DecisionReason[], targetHeight: number | null): string {
  switch (strategy) {
    case 'direct_play':
      return reasons.includes('codec_unknown_assumed_compatible')
        ? 'Playing the original file. Helix has not analysed this file yet, so playback relies on your browser supporting it.'
        : 'Playing the original file — your browser supports this format directly.'
    case 'remux':
      if (reasons.includes('audio_track_selected')) return 'Repackaging the original video and the selected audio track for your browser. Quality is unchanged.'
      return 'Repackaging the original streams into a format your browser can play. Quality is unchanged.'
    case 'audio_transcode':
      return 'Video plays unchanged; the audio is being converted because your browser cannot decode the original audio format.'
    case 'transcode':
      if (reasons.includes('quality_limit') || reasons.includes('client_resolution_limit')) {
        return `Converting video to ${targetHeight ?? 'a lower'}p to match your quality setting.`
      }
      if (reasons.includes('hdr_tonemap') || reasons.includes('hdr_tonemap_unavailable')) {
        return reasons.includes('subtitle_burn_in')
          ? 'Converting HDR video to standard range and drawing the picture-based subtitles into it.'
          : 'Converting HDR video to standard range so colours look right on your screen.'
      }
      if (reasons.includes('subtitle_burn_in')) return 'Drawing the picture-based subtitles into the video, because they cannot be shown as a separate track.'
      return 'Converting the video because your browser cannot decode the original video format.'
    case 'unsupported':
      if (reasons.includes('no_playable_streams')) return 'This file contains no playable audio or video.'
      if (reasons.includes('server_ffmpeg_unavailable') || reasons.includes('server_transcode_unavailable')) {
        return 'This format needs conversion, but media conversion is not available on this Home. Ask your Helix admin to install FFmpeg.'
      }
      return 'This file cannot be played in this browser.'
  }
}

export function decidePlayback(
  media: DecisionMedia,
  client: ClientProfile,
  server: ServerProfile,
  req: DecisionRequest = {}
): PlaybackDecision {
  const containers = new Set(client.containers.map((c) => normalizeContainer(c)!))
  const vcodecs = new Set(client.videoCodecs.map((c) => normalizeVideoCodec(c)!))
  const acodecs = new Set(client.audioCodecs.map((c) => normalizeAudioCodec(c)!))

  const videoStreams = media.streams.filter((s) => s.kind === 'video')
  const audioStreams = media.streams.filter((s) => s.kind === 'audio')
  const subStreams = media.streams.filter((s) => s.kind === 'subtitle')

  const quality: QualityPreference = req.quality ?? req.preferences?.playbackQuality ?? 'original'
  const qualityCap = quality === 'original' ? null : QUALITY_HEIGHTS[quality]
  const clientCap = client.maxHeight && client.maxHeight > 0 ? client.maxHeight : null
  const cap = qualityCap && clientCap ? Math.min(qualityCap, clientCap) : (qualityCap ?? clientCap)

  const audio = pickAudio(audioStreams, req)
  const sub = pickSubtitle(subStreams, audio, req)

  const audioTracks: TrackOption[] = audioStreams.map((s) => ({
    id: s.id, typeIndex: s.typeIndex, label: audioLabel(s), language: s.language, codec: s.codec,
    isDefault: s.isDefault, isForced: false, deliverable: true,
  }))
  const subtitleTracks: TrackOption[] = subStreams.map((s) => ({
    id: s.id, typeIndex: s.typeIndex, label: subtitleLabel(s), language: s.language, codec: s.codec,
    isDefault: s.isDefault, isForced: s.isForced, deliverable: isTextSubtitleCodec(s.codec),
    burnIn: isImageSubtitleCodec(s.codec) && server.canTranscode,
  }))

  const subtitleDeliverable = sub ? isTextSubtitleCodec(sub.codec) : false
  const subtitle = sub && subtitleDeliverable ? { id: sub.id, label: subtitleLabel(sub), forced: sub.isForced } : null
  const burn = !!sub && isImageSubtitleCodec(sub.codec) && server.canTranscode
  const burnSubtitle = sub && burn ? { id: sub.id, typeIndex: sub.typeIndex, label: subtitleLabel(sub) } : null
  const subtitleNotice = sub && !subtitleDeliverable && !burn ? 'subtitle_format_unsupported' as const : null
  const hdr: HdrFormat | null = videoStreams[0]?.hdrFormat ?? null
  const needsTonemap = !!hdr && !client.hdr && server.canTranscode

  const base = { audioTracks, subtitleTracks, subtitle, subtitleNotice, burnSubtitle, hdr, tonemap: needsTonemap, quality }
  const container = normalizeContainer(media.container)
  const height = videoStreams[0]?.height ?? media.height
  const videoCodec = normalizeVideoCodec(videoStreams[0]?.codec ?? media.videoCodec)
  const audioCodec = normalizeAudioCodec(audio?.codec ?? (media.probed ? null : media.audioCodec))
  const hasVideo = media.probed ? videoStreams.length > 0 : true
  const hasAudio = media.probed ? audioStreams.length > 0 : true

  if (media.probed && !hasVideo && !hasAudio) {
    const reasons: DecisionReason[] = ['no_playable_streams']
    return { ...base, strategy: 'unsupported', reasons, explanation: explain('unsupported', reasons, null), videoAction: 'none', audioAction: 'none', audioTrack: null, targetHeight: null }
  }

  const reasons: DecisionReason[] = []
  if (!media.probed) reasons.push('not_probed')

  const containerOk = !!container && containers.has(container)
  // Unknown codecs (never probed, nothing in the filename) are assumed compatible
  // only for direct play — the legacy Helix behaviour.
  const videoKnown = !hasVideo || videoCodec !== null
  const audioKnown = !hasAudio || audioCodec !== null
  const videoOk = !hasVideo || videoCodec === null || vcodecs.has(videoCodec)
  const audioOk = !hasAudio || audioCodec === null || acodecs.has(audioCodec)
  const needsDownscale = !!(cap && height && height > cap)
  // Anything that changes the picture itself forces a video re-encode.
  const reencode = needsDownscale || needsTonemap || burn
  const nonDefaultAudio = !!audio && audioStreams.length > 1 && audio.typeIndex !== 0

  if (!containerOk) reasons.push('container_unsupported')
  if (!videoOk) reasons.push('video_codec_unsupported')
  if (!audioOk) reasons.push('audio_codec_unsupported')
  if (nonDefaultAudio) reasons.push('audio_track_selected')
  if (hdr && !client.hdr) reasons.push(server.canTranscode ? (server.canTonemap === false ? 'hdr_tonemap_unavailable' : 'hdr_tonemap') : 'hdr_not_converted')
  if (burn) reasons.push('subtitle_burn_in')
  if (needsDownscale) reasons.push(qualityCap && (!clientCap || qualityCap <= clientCap) ? 'quality_limit' : 'client_resolution_limit')

  const audioTrack = audio ? audio.typeIndex : null
  const targetHeight = needsDownscale ? cap : null

  if (containerOk && videoOk && audioOk && !reencode && !nonDefaultAudio) {
    if (!videoKnown || !audioKnown) reasons.push('codec_unknown_assumed_compatible')
    if (reasons.length === 0) reasons.push('compatible')
    return { ...base, strategy: 'direct_play', reasons, explanation: explain('direct_play', reasons, null), videoAction: hasVideo ? 'direct' : 'none', audioAction: hasAudio ? 'direct' : 'none', audioTrack, targetHeight: null }
  }

  if (!server.canRemux) {
    reasons.push('server_ffmpeg_unavailable')
    return { ...base, strategy: 'unsupported', reasons, explanation: explain('unsupported', reasons, null), videoAction: 'none', audioAction: 'none', audioTrack, targetHeight: null }
  }

  const videoCopyable = !hasVideo || (videoCodec !== null && MP4_COPYABLE_VIDEO.has(videoCodec))
  const audioCopyable = !hasAudio || (audioCodec !== null && MP4_COPYABLE_AUDIO.has(audioCodec))

  if (videoOk && !reencode && videoCopyable) {
    if (audioOk && audioCopyable) {
      return { ...base, strategy: 'remux', reasons, explanation: explain('remux', reasons, null), videoAction: hasVideo ? 'copy' : 'none', audioAction: hasAudio ? 'copy' : 'none', audioTrack, targetHeight: null }
    }
    if (!audioCopyable && audioOk) reasons.push('audio_not_copyable')
    if (server.canTranscode) {
      return { ...base, strategy: 'audio_transcode', reasons, explanation: explain('audio_transcode', reasons, null), videoAction: hasVideo ? 'copy' : 'none', audioAction: 'transcode', audioTrack, targetHeight: null }
    }
  }

  if (videoOk && !videoCopyable) reasons.push('video_not_copyable')
  if (!server.canTranscode) {
    reasons.push('server_transcode_unavailable')
    return { ...base, strategy: 'unsupported', reasons, explanation: explain('unsupported', reasons, null), videoAction: 'none', audioAction: 'none', audioTrack, targetHeight: null }
  }
  return { ...base, strategy: 'transcode', reasons, explanation: explain('transcode', reasons, targetHeight), videoAction: hasVideo ? 'transcode' : 'none', audioAction: hasAudio ? 'transcode' : 'none', audioTrack, targetHeight }
}
