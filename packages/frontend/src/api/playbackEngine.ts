import { apiFetch } from './client'
import type { ClientProfile } from '../services/clientCapabilities'

export type PlaybackStrategy = 'direct_play' | 'remux' | 'audio_transcode' | 'transcode' | 'unsupported'
export type QualityPreference = 'original' | '2160p' | '1080p' | '720p' | '480p'
export type SubtitleMode = 'off' | 'auto' | 'always' | 'forced_only'

export interface TrackOption {
  id: string
  typeIndex: number
  label: string
  language: string | null
  codec: string | null
  isDefault: boolean
  isForced: boolean
  deliverable: boolean
  /** Picture-based subtitle that Helix draws into the video (needs server conversion). */
  burnIn?: boolean
  url?: string | null
}

export interface LocalPlaybackDecision {
  local: true
  fileId: string
  versionId: string
  strategy: PlaybackStrategy
  reasons: string[]
  explanation: string
  streamUrl: string | null
  seekMode: 'native' | 'restart'
  startSeconds: number
  durationSeconds: number | null
  audioTrack: number | null
  audioTracks: TrackOption[]
  subtitleTracks: TrackOption[]
  subtitle: { id: string; label: string; forced: boolean; url: string } | null
  subtitleNotice: 'subtitle_format_unsupported' | null
  burnedSubtitle?: { id: string; label: string } | null
  hdr?: 'hdr10' | 'hlg' | 'dolby_vision' | null
  tonemap?: boolean
  quality: QualityPreference
  targetHeight: number | null
  sourceHeight: number | null
  expiresAt?: string
  refreshAfter?: string
}

export type PlaybackDecisionResponse = LocalPlaybackDecision | { local: false }

export interface PlaybackDecisionRequest {
  client: ClientProfile
  audioTrack?: number | null
  subtitleTrack?: string | 'off' | null
  quality?: QualityPreference | null
  startSeconds?: number
}

export function requestPlaybackDecision(mediaItemId: string, body: PlaybackDecisionRequest) {
  return apiFetch<PlaybackDecisionResponse>(`/api/v1/media/${mediaItemId}/playback-decision`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export interface ViewerPreferences {
  audioLanguage: string | null
  subtitleLanguage: string | null
  subtitleMode: SubtitleMode
  playbackQuality: QualityPreference
  [key: string]: unknown
}

export function getViewerPreferences() {
  return apiFetch<ViewerPreferences>('/api/v1/me/preferences')
}

export function updateViewerPreferences(patch: Partial<ViewerPreferences>) {
  return apiFetch<ViewerPreferences>('/api/v1/me/preferences', { method: 'PUT', body: JSON.stringify(patch) })
}

export interface HwAccelReport {
  kind: string
  label: string
  encoder: string
  compiled: boolean
  devicePresent: boolean
  detected: boolean
  qualification: 'not_run' | 'passed' | 'failed'
  qualifiedAt: string | null
  failureCode: string | null
}

export interface ServerPlaybackCapabilities {
  ffmpeg: { available: boolean; version: string | null }
  ffprobe: { available: boolean; version: string | null }
  software: { h264Encoder: boolean; aacEncoder: boolean; qualification: 'not_run' | 'passed' | 'failed'; qualifiedAt: string | null }
  hardware: HwAccelReport[]
  activeVideoEncoder: string | null
  canRemux: boolean
  canTranscode: boolean
  maxConcurrentTranscodes: number
}

export function getServerPlaybackCapabilities() {
  return apiFetch<ServerPlaybackCapabilities>('/api/v1/admin/playback/capabilities')
}

export function qualifyServerEncoders() {
  return apiFetch<ServerPlaybackCapabilities>('/api/v1/admin/playback/capabilities/qualify', { method: 'POST', body: '{}' })
}

export function probeUnanalysedFiles(limit = 100) {
  return apiFetch<{ probed: number }>('/api/v1/admin/playback/probe', { method: 'POST', body: JSON.stringify({ limit }) })
}
