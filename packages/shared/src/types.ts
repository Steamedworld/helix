export type NodeKind = 'local' | 'remote'
export type NodeStatus = 'online' | 'offline' | 'unknown' | 'error'
export type LibraryKind = 'movies' | 'tv' | 'music' | 'photos' | 'other'
export type ScanStatus = 'idle' | 'scanning' | 'error'
export type MediaItemKind = 'movie' | 'show' | 'season' | 'episode' | 'track' | 'album' | 'photo' | 'other'
export type MetadataStatus = 'unknown' | 'local' | 'matched' | 'needs_review' | 'error'
export type UserRole = 'admin' | 'user'
export type PlaybackState = 'starting' | 'playing' | 'paused' | 'stopped' | 'error'

export interface Node {
  id: string
  name: string
  kind: NodeKind
  base_url: string | null
  status: NodeStatus
  last_seen_at?: number | null
  last_sync_at?: number | null
  last_error?: string | null
  created_at: string
  updated_at: string
}

export interface Library {
  id: string
  node_id: string
  name: string
  kind: LibraryKind
  root_path: string
  scan_status: ScanStatus
  created_at: string
  updated_at: string
}

export interface MediaItem {
  id: string
  library_id: string
  parent_id: string | null
  kind: MediaItemKind
  title: string
  sort_title: string | null
  year: number | null
  overview: string | null
  poster_path: string | null
  backdrop_path: string | null
  original_title: string | null
  release_date: string | null
  content_rating: string | null
  runtime_seconds: number | null
  season_number: number | null
  episode_number: number | null
  episode_title: string | null
  absolute_episode_number: number | null
  metadata_status: MetadataStatus
  metadata_source: string | null
  metadata_updated_at: number | null
  external_tmdb_id: string | null
  external_tvdb_id: string | null
  external_musicbrainz_id: string | null
  created_at: string
  updated_at: string
  // Derived URL fields (computed by API, not stored)
  posterUrl?: string | null
  backdropUrl?: string | null
}

export interface MediaVersion {
  id: string
  media_item_id: string
  label: string | null
  quality_label: string | null
  resolution_width: number | null
  resolution_height: number | null
  video_codec: string | null
  audio_codec: string | null
  container: string | null
  duration_seconds: number | null
  created_at: string
  updated_at: string
}

export interface MediaFile {
  id: string
  node_id: string
  library_id: string
  media_item_id: string
  media_version_id: string
  path: string
  filename: string
  extension: string
  size_bytes: number | null
  file_hash: string | null
  missing_at: number | null
  discovered_at: string
  updated_at: string
}

export interface User {
  id: string
  display_name: string
  role: UserRole
  created_at: string
  updated_at: string
}

export interface WatchState {
  id: string
  user_id: string
  media_item_id: string
  position_seconds: number
  duration_seconds: number | null
  completed: boolean
  updated_at: string
  /** Monotonic progress revision (Wave IV continuity). Sent back as base_revision on writes. */
  revision?: number
  /** Federated progress push status — only present when push has been attempted */
  progress_push_status?: string | null
  progress_push_at?: string | null
  progress_push_error_code?: string | null
}

export interface PlaybackSession {
  id: string
  user_id: string
  node_id: string
  media_item_id: string
  media_version_id: string
  media_file_id: string
  state: PlaybackState
  started_at: string
  updated_at: string
}

// API response wrappers
export interface ApiSuccess<T> {
  ok: true
  data: T
}

export interface ApiError {
  ok: false
  error: string
  details?: unknown
}

export type ApiResponse<T> = ApiSuccess<T> | ApiError
