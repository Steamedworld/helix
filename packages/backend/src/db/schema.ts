import { sqliteTable, text, integer, real, uniqueIndex, index, primaryKey } from 'drizzle-orm/sqlite-core'

export const nodes = sqliteTable('nodes', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  kind: text('kind', { enum: ['local', 'remote'] }).notNull().default('local'),
  base_url: text('base_url'),
  status: text('status', { enum: ['online', 'offline', 'unknown', 'error'] }).notNull().default('unknown'),
  api_token_encrypted: text('api_token_encrypted'),
  federation_token_hash: text('federation_token_hash'),
  last_seen_at: integer('last_seen_at'),
  last_sync_at: integer('last_sync_at'),
  last_error: text('last_error'),
  capabilities_json: text('capabilities_json'),
  last_sync_mode: text('last_sync_mode'),
  last_sync_fallback_reason: text('last_sync_fallback_reason'),
  last_sync_items_synced: integer('last_sync_items_synced').notNull().default(0),
  last_sync_versions_synced: integer('last_sync_versions_synced').notNull().default(0),
  last_sync_files_synced: integer('last_sync_files_synced').notNull().default(0),
  last_sync_tombstones_applied: integer('last_sync_tombstones_applied').notNull().default(0),
  last_sync_libraries_removed: integer('last_sync_libraries_removed').notNull().default(0),
  last_sync_items_removed: integer('last_sync_items_removed').notNull().default(0),
  last_sync_versions_removed: integer('last_sync_versions_removed').notNull().default(0),
  last_sync_files_removed: integer('last_sync_files_removed').notNull().default(0),
  last_sync_diagnostics_updated_at: text('last_sync_diagnostics_updated_at'),
  last_sync_attempt_at: text('last_sync_attempt_at'),
  last_sync_error_at: text('last_sync_error_at'),
  last_sync_error_code: text('last_sync_error_code'),
  last_sync_error_message: text('last_sync_error_message'),
  // Playback failure diagnostics — populated by the proxy stream handler
  last_playback_issue_at: text('last_playback_issue_at'),
  last_playback_issue_mode: text('last_playback_issue_mode'),
  last_playback_issue_code: text('last_playback_issue_code'),
  last_playback_issue_message: text('last_playback_issue_message'),
  // Federated watch-progress sync settings (both default to disabled — bilateral opt-in)
  progress_sync_enabled: integer('progress_sync_enabled').notNull().default(0),
  allow_progress_push: integer('allow_progress_push').notNull().default(0),
  allow_progress_receive: integer('allow_progress_receive').notNull().default(0),
  // Per-user viewer identity — bilateral opt-in (default disabled). Both Homes must enable.
  allow_progress_user_identity: integer('allow_progress_user_identity').notNull().default(0),
  // Invitation-established relationships. A source Home stores each peer's own credential
  // as the peer row's federation_token_hash; revoking the relationship clears it.
  pairing_origin: text('pairing_origin', { enum: ['invite', 'inbound_invite'] }),
  credential_issued_at: integer('credential_issued_at'),
  credential_confirmed_at: integer('credential_confirmed_at'),
  relationship_revoked_at: integer('relationship_revoked_at'),
  redemption_recoveries: integer('redemption_recoveries').notNull().default(0),
  // Credential rotation (Wave III). Source: proposed credential awaiting confirmation. Viewer: the new
  // credential, encrypted, held until the source confirms it.
  pending_credential_hash: text('pending_credential_hash'),
  pending_credential_expires_at: integer('pending_credential_expires_at'),
  credential_rotated_at: integer('credential_rotated_at'),
  pending_token_encrypted: text('pending_token_encrypted'),
  rotation_state: text('rotation_state', { enum: ['in_progress', 'failed'] }),
  rotation_started_at: integer('rotation_started_at'),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  display_name: text('display_name').notNull(),
  role: text('role', { enum: ['admin', 'user'] }).notNull().default('user'),
  username: text('username').unique(),
  password_hash: text('password_hash'),
  disabled: integer('disabled').notNull().default(0),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  user_id: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  token_hash: text('token_hash').notNull().unique(),
  created_at: integer('created_at').notNull(),
  expires_at: integer('expires_at').notNull(),
  last_seen_at: integer('last_seen_at').notNull(),
  user_agent: text('user_agent'),
  revoked_at: integer('revoked_at'),
})

export const deviceSessions = sqliteTable('device_sessions', {
  id: text('id').primaryKey(),
  user_id: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  device_name: text('device_name').notNull(),
  platform: text('platform').notNull(),
  access_hash: text('access_hash').notNull().unique(),
  access_expires_at: integer('access_expires_at').notNull(),
  refresh_hash: text('refresh_hash').notNull().unique(),
  prev_refresh_hash: text('prev_refresh_hash'),
  refresh_expires_at: integer('refresh_expires_at').notNull(),
  absolute_expires_at: integer('absolute_expires_at').notNull(),
  created_at: integer('created_at').notNull(),
  last_seen_at: integer('last_seen_at').notNull(),
  last_refreshed_at: integer('last_refreshed_at'),
  revoked_at: integer('revoked_at'),
  revoked_reason: text('revoked_reason'),
  /** Wave V Cast: this device has opted in to being a playback target for the same member's other devices. */
  cast_receiver: integer('cast_receiver').notNull().default(0),
  cast_seen_at: integer('cast_seen_at'),
  /** Explicit owner choice on the receiver itself: start handed-off playback without an on-screen confirmation. */
  cast_auto_accept: integer('cast_auto_accept').notNull().default(0),
}, (t) => ({
  prevRefreshIdx: index('device_sessions_prev_refresh_idx').on(t.prev_refresh_hash),
  userIdx: index('device_sessions_user_idx').on(t.user_id),
}))

export const devicePairings = sqliteTable('device_pairings', {
  id: text('id').primaryKey(),
  code_hash: text('code_hash').notNull().unique(),
  poll_hash: text('poll_hash').notNull(),
  device_name: text('device_name').notNull(),
  platform: text('platform').notNull(),
  status: text('status').notNull(), // pending | approved | denied | consumed
  user_id: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
  created_at: integer('created_at').notNull(),
  expires_at: integer('expires_at').notNull(),
  decided_at: integer('decided_at'),
  consumed_at: integer('consumed_at'),
}, (t) => ({
  statusIdx: index('device_pairings_status_idx').on(t.status, t.expires_at),
}))

export const libraries = sqliteTable('libraries', {
  id: text('id').primaryKey(),
  node_id: text('node_id').notNull().references(() => nodes.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  kind: text('kind', { enum: ['movies', 'tv', 'music', 'photos', 'other'] }).notNull().default('movies'),
  root_path: text('root_path').notNull(),
  scan_status: text('scan_status', { enum: ['idle', 'scanning', 'error'] }).notNull().default('idle'),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const mediaItems = sqliteTable('media_items', {
  id: text('id').primaryKey(),
  library_id: text('library_id').notNull().references(() => libraries.id, { onDelete: 'cascade' }),
  parent_id: text('parent_id'),
  kind: text('kind', { enum: ['movie', 'show', 'season', 'episode', 'track', 'album', 'photo', 'other'] }).notNull().default('movie'),
  title: text('title').notNull(),
  sort_title: text('sort_title'),
  year: integer('year'),
  overview: text('overview'),
  poster_path: text('poster_path'),
  backdrop_path: text('backdrop_path'),
  original_title: text('original_title'),
  release_date: text('release_date'),
  content_rating: text('content_rating'),
  runtime_seconds: integer('runtime_seconds'),
  season_number: integer('season_number'),
  episode_number: integer('episode_number'),
  episode_title: text('episode_title'),
  absolute_episode_number: integer('absolute_episode_number'),
  metadata_status: text('metadata_status', { enum: ['unknown', 'local', 'matched', 'needs_review', 'error'] }).notNull().default('unknown'),
  metadata_source: text('metadata_source'),
  metadata_updated_at: integer('metadata_updated_at'),
  external_tmdb_id: text('external_tmdb_id'),
  external_tvdb_id: text('external_tvdb_id'),
  external_musicbrainz_id: text('external_musicbrainz_id'),
  // JSON array of field names an operator edited by hand; providers never overwrite them.
  locked_fields: text('locked_fields'),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const mediaVersions = sqliteTable('media_versions', {
  id: text('id').primaryKey(),
  media_item_id: text('media_item_id').notNull().references(() => mediaItems.id, { onDelete: 'cascade' }),
  label: text('label'),
  quality_label: text('quality_label'),
  resolution_width: integer('resolution_width'),
  resolution_height: integer('resolution_height'),
  video_codec: text('video_codec'),
  audio_codec: text('audio_codec'),
  container: text('container'),
  duration_seconds: real('duration_seconds'),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const mediaFiles = sqliteTable('media_files', {
  id: text('id').primaryKey(),
  node_id: text('node_id').notNull().references(() => nodes.id, { onDelete: 'cascade' }),
  library_id: text('library_id').notNull().references(() => libraries.id, { onDelete: 'cascade' }),
  media_item_id: text('media_item_id').notNull().references(() => mediaItems.id, { onDelete: 'cascade' }),
  media_version_id: text('media_version_id').notNull().references(() => mediaVersions.id, { onDelete: 'cascade' }),
  path: text('path').notNull().unique(),
  filename: text('filename').notNull(),
  extension: text('extension').notNull(),
  size_bytes: integer('size_bytes'),
  file_hash: text('file_hash'),
  missing_at: integer('missing_at'),
  discovered_at: text('discovered_at').notNull(),
  updated_at: text('updated_at').notNull(),
  // Probe bookkeeping (Phase 2). NULL probed_at ⇒ never probed.
  probed_at: integer('probed_at'),
  probe_status: text('probe_status'),
  bit_rate: integer('bit_rate'),
  // Change detection (Phase 3): last observed modification time.
  mtime_ms: integer('mtime_ms'),
})

/**
 * Stream inventory for a media file: ffprobe-reported embedded streams plus sidecar
 * subtitle files. sidecar_filename is a bare filename resolved against the media
 * file's own directory — never an arbitrary path.
 */
export const mediaStreams = sqliteTable('media_streams', {
  id: text('id').primaryKey(),
  media_file_id: text('media_file_id').notNull().references(() => mediaFiles.id, { onDelete: 'cascade' }),
  stream_index: integer('stream_index'),
  kind: text('kind', { enum: ['video', 'audio', 'subtitle'] }).notNull(),
  type_index: integer('type_index').notNull(),
  codec: text('codec'),
  language: text('language'),
  title: text('title'),
  channels: integer('channels'),
  width: integer('width'),
  height: integer('height'),
  bit_rate: integer('bit_rate'),
  is_default: integer('is_default').notNull().default(0),
  is_forced: integer('is_forced').notNull().default(0),
  is_hearing_impaired: integer('is_hearing_impaired').notNull().default(0),
  source: text('source', { enum: ['embedded', 'sidecar'] }).notNull().default('embedded'),
  sidecar_filename: text('sidecar_filename'),
  hdr_format: text('hdr_format', { enum: ['hdr10', 'hlg', 'dolby_vision'] }),
  bit_depth: integer('bit_depth'),
  created_at: text('created_at').notNull(),
}, (t) => ({
  idx_file: index('idx_media_streams_file').on(t.media_file_id, t.kind),
}))

/** Genres per item (provider or manual). */
export const mediaGenres = sqliteTable('media_genres', {
  media_item_id: text('media_item_id').notNull().references(() => mediaItems.id, { onDelete: 'cascade' }),
  genre: text('genre').notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.media_item_id, t.genre] }),
  idx_genre: index('idx_media_genres_genre').on(t.genre),
}))

/** Cast and crew credits per item. */
export const mediaPeople = sqliteTable('media_people', {
  id: text('id').primaryKey(),
  media_item_id: text('media_item_id').notNull().references(() => mediaItems.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  role: text('role', { enum: ['cast', 'director', 'writer', 'creator'] }).notNull(),
  character: text('character'),
  sort_order: integer('sort_order').notNull().default(0),
}, (t) => ({
  idx_item: index('idx_media_people_item').on(t.media_item_id, t.sort_order),
  idx_name: index('idx_media_people_name').on(t.name),
}))

/**
 * Collections. owner_user_id NULL with visibility 'household' = admin-curated,
 * visible to every user (items still filtered by that user's library permissions).
 * kind 'smart' stores validated rules_json and is evaluated per viewer.
 */
export const collections = sqliteTable('collections', {
  id: text('id').primaryKey(),
  owner_user_id: text('owner_user_id').references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
  kind: text('kind', { enum: ['manual', 'smart', 'intelligent'] }).notNull().default('manual'),
  rules_json: text('rules_json'),
  visibility: text('visibility', { enum: ['private', 'household'] }).notNull().default('private'),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const collectionItems = sqliteTable('collection_items', {
  collection_id: text('collection_id').notNull().references(() => collections.id, { onDelete: 'cascade' }),
  media_item_id: text('media_item_id').notNull().references(() => mediaItems.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  added_at: text('added_at').notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.collection_id, t.media_item_id] }),
}))

/** Per-member watchlist (personal; never exposed to other members). */
export const watchlist = sqliteTable('watchlist', {
  user_id: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  media_item_id: text('media_item_id').notNull().references(() => mediaItems.id, { onDelete: 'cascade' }),
  added_at: text('added_at').notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.user_id, t.media_item_id] }),
  idx_user_added: index('idx_watchlist_user_added').on(t.user_id, t.added_at),
}))

/** Per-user viewer preferences (validated JSON). */
export const userPreferences = sqliteTable('user_preferences', {
  user_id: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  prefs_json: text('prefs_json').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const watchStates = sqliteTable('watch_states', {
  id: text('id').primaryKey(),
  user_id: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  media_item_id: text('media_item_id').notNull().references(() => mediaItems.id, { onDelete: 'cascade' }),
  position_seconds: real('position_seconds').notNull().default(0),
  duration_seconds: real('duration_seconds'),
  completed: integer('completed', { mode: 'boolean' }).notNull().default(false),
  updated_at: text('updated_at').notNull(),
  // Continuity (Wave IV): bumped on every accepted write; lets clients detect that another device moved on.
  revision: integer('revision').notNull().default(0),
  last_writer: text('last_writer'),
  // Viewer-side federated push sync status
  progress_push_status: text('progress_push_status'),
  progress_push_at: text('progress_push_at'),
  progress_push_error_code: text('progress_push_error_code'),
})

export const playbackSessions = sqliteTable('playback_sessions', {
  id: text('id').primaryKey(),
  user_id: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  node_id: text('node_id').notNull().references(() => nodes.id, { onDelete: 'cascade' }),
  media_item_id: text('media_item_id').notNull().references(() => mediaItems.id, { onDelete: 'cascade' }),
  media_version_id: text('media_version_id').notNull().references(() => mediaVersions.id, { onDelete: 'cascade' }),
  media_file_id: text('media_file_id').notNull().references(() => mediaFiles.id, { onDelete: 'cascade' }),
  state: text('state', { enum: ['starting', 'playing', 'paused', 'stopped', 'error'] }).notNull().default('starting'),
  started_at: text('started_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const integrations = sqliteTable('integrations', {
  id: text('id').primaryKey(),
  kind: text('kind', { enum: ['radarr', 'sonarr', 'lidarr', 'prowlarr', 'other'] }).notNull(),
  name: text('name').notNull(),
  base_url: text('base_url').notNull(),
  api_key_encrypted: text('api_key_encrypted').notNull(),
  enabled: integer('enabled').notNull().default(1),
  status: text('status', { enum: ['unknown', 'online', 'offline', 'error'] }).notNull().default('unknown'),
  last_checked_at: integer('last_checked_at'),
  last_synced_at: integer('last_synced_at'),
  last_error: text('last_error'),
  webhook_enabled: integer('webhook_enabled').notNull().default(0),
  webhook_secret_hash: text('webhook_secret_hash'),
  last_webhook_at: integer('last_webhook_at'),
  last_webhook_event: text('last_webhook_event'),
  last_webhook_error: text('last_webhook_error'),
  created_at: integer('created_at').notNull(),
  updated_at: integer('updated_at').notNull(),
})

export const enrichmentJobs = sqliteTable('enrichment_jobs', {
  id: text('id').primaryKey(),
  media_item_id: text('media_item_id').notNull().references(() => mediaItems.id, { onDelete: 'cascade' }),
  status: text('status', { enum: ['pending', 'running', 'done', 'failed'] }).notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  max_attempts: integer('max_attempts').notNull().default(3),
  last_error: text('last_error'),
  created_at: integer('created_at').notNull(),
  updated_at: integer('updated_at').notNull(),
})

export const libraryPermissions = sqliteTable('library_permissions', {
  id: text('id').primaryKey(),
  library_id: text('library_id').notNull().references(() => libraries.id, { onDelete: 'cascade' }),
  user_id: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  can_view: integer('can_view', { mode: 'boolean' }).notNull().default(true),
  can_play: integer('can_play', { mode: 'boolean' }).notNull().default(true),
  /** Wave V: durable offline copies. Independent of can_play and OFF unless an admin grants it. */
  can_download: integer('can_download', { mode: 'boolean' }).notNull().default(false),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
}, (t) => ({
  unique_user_library: uniqueIndex('idx_lib_perms_unique').on(t.library_id, t.user_id),
  idx_user: index('idx_lib_perms_user').on(t.user_id),
}))

export const externalMediaLinks = sqliteTable('external_media_links', {
  id: text('id').primaryKey(),
  media_item_id: text('media_item_id').notNull().references(() => mediaItems.id, { onDelete: 'cascade' }),
  integration_id: text('integration_id').notNull().references(() => integrations.id, { onDelete: 'cascade' }),
  external_kind: text('external_kind', { enum: ['radarr_movie', 'sonarr_series', 'sonarr_episode'] }).notNull(),
  external_id: text('external_id').notNull(),
  external_guid: text('external_guid'),
  external_title: text('external_title'),
  monitored: integer('monitored'),
  quality_profile: text('quality_profile'),
  root_path: text('root_path'),
  last_synced_at: integer('last_synced_at'),
  created_at: integer('created_at').notNull(),
  updated_at: integer('updated_at').notNull(),
})

export const catalogTombstones = sqliteTable('catalog_tombstones', {
  id: text('id').primaryKey(),
  node_id: text('node_id').notNull().references(() => nodes.id, { onDelete: 'cascade' }),
  entity_type: text('entity_type', { enum: ['library', 'media_item', 'media_version', 'media_file'] }).notNull(),
  entity_id: text('entity_id').notNull(),
  /** Library the entity belonged to (NULL for rows created before Wave III). */
  library_id: text('library_id'),
  deleted_at: text('deleted_at').notNull(),
  reason: text('reason', { enum: ['scan_missing', 'integration_delete', 'admin_disconnect', 'unknown'] }),
  created_at: text('created_at').notNull(),
}, (t) => ({
  idx_node_deleted: index('idx_tombstones_node_deleted').on(t.node_id, t.deleted_at),
  idx_entity: index('idx_tombstones_entity').on(t.entity_type, t.entity_id),
  idx_deleted_at: index('idx_tombstones_deleted_at').on(t.deleted_at),
}))

/** A disconnect whose source Home could not be told yet; retried with bounded backoff. */
export const pendingRemoteRevocations = sqliteTable('pending_remote_revocations', {
  id: text('id').primaryKey(),
  home_name: text('home_name').notNull(),
  base_url: text('base_url').notNull(),
  credential_encrypted: text('credential_encrypted'),
  state: text('state', { enum: ['pending', 'confirmed', 'abandoned'] }).notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  next_attempt_at: integer('next_attempt_at').notNull(),
  last_error_code: text('last_error_code'),
  created_at: integer('created_at').notNull(),
  updated_at: integer('updated_at').notNull(),
})

/** Source-side sharing: which local libraries a scoped Trusted Home may use. No row = no access. */
export const peerLibraryGrants = sqliteTable('peer_library_grants', {
  node_id: text('node_id').notNull().references(() => nodes.id, { onDelete: 'cascade' }),
  library_id: text('library_id').notNull().references(() => libraries.id, { onDelete: 'cascade' }),
  can_view: integer('can_view').notNull().default(1),
  can_play: integer('can_play').notNull().default(0),
  granted_at: integer('granted_at').notNull(),
  updated_at: integer('updated_at').notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.node_id, t.library_id] }),
  idx_library: index('idx_peer_grants_library').on(t.library_id),
}))

export const trustedHomeInvites = sqliteTable('trusted_home_invites', {
  id: text('id').primaryKey(),
  token_hash: text('token_hash').notNull().unique(),
  label: text('label'),
  expires_at: integer('expires_at'),
  used_at: integer('used_at'),
  revoked_at: integer('revoked_at'),
  used_by_home_name: text('used_by_home_name'),
  used_by_address: text('used_by_address'),
  redeemed_node_id: text('redeemed_node_id'),
  redemption_proof_hash: text('redemption_proof_hash'),
  created_by_user_id: text('created_by_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  created_at: integer('created_at').notNull(),
  updated_at: integer('updated_at').notNull(),
}, (t) => ({
  idx_token_hash: uniqueIndex('idx_invites_token_hash').on(t.token_hash),
}))

/**
 * Remote watch-progress records.
 *
 * Source-side: progress entries pushed from a viewer Trusted Home.
 * identity: the calling Home sends no local user ID; we derive a stable
 * viewer hash from the caller's node ID (and optional clientEventId) so
 * all progress from one node maps to one pseudo-viewer.
 *
 * MUST NOT store: viewer session ID, local user IDs of the source Home,
 * filesystem paths, federation token values, or Authorization header contents.
 */
/**
 * Durable outbox for federated progress push jobs.
 *
 * Viewer-side: each row is a pending push to a source Trusted Home.
 * Worker processes rows in status 'pending'/'failed' up to max_attempts.
 *
 * MUST NOT store: user_id, federation token, raw URL, username, email,
 * filesystem path, Authorization header, or raw error body.
 */
export const federatedProgressOutbox = sqliteTable('federated_progress_outbox', {
  id: text('id').primaryKey(),
  node_id: text('node_id').notNull().references(() => nodes.id, { onDelete: 'cascade' }),
  media_id: text('media_id').notNull(),
  client_event_id: text('client_event_id').notNull(),
  position_seconds: real('position_seconds').notNull(),
  duration_seconds: real('duration_seconds'),
  watched: integer('watched').notNull().default(0),
  local_updated_at: text('local_updated_at').notNull(),
  attempt_count: integer('attempt_count').notNull().default(0),
  max_attempts: integer('max_attempts').notNull().default(3),
  status: text('status', { enum: ['pending', 'in_progress', 'synced', 'failed', 'abandoned'] })
    .notNull()
    .default('pending'),
  // Opaque HMAC viewer-identity hash for user_v1 mode. NULL ⇒ node_v1 (aggregate). No user_id ever stored.
  viewer_identity_hash: text('viewer_identity_hash'),
  next_attempt_at: text('next_attempt_at').notNull(),
  last_attempt_at: text('last_attempt_at'),
  last_error_code: text('last_error_code'),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
}, (t) => ({
  idx_status_next: index('idx_fpo_status_next').on(t.status, t.next_attempt_at),
  idx_node: index('idx_fpo_node').on(t.node_id, t.status),
  unique_node_media_event: uniqueIndex('idx_fpo_unique').on(t.node_id, t.media_id, t.client_event_id),
}))

/**
 * Privacy-safe audit trail for Trusted Home operations.
 *
 * Best-effort, non-blocking — a write failure here MUST NOT break any primary operation.
 *
 * MUST NOT store: user_id, local user ID, federation token, remote_viewer_hash,
 * raw URL, filesystem path, Authorization header, raw error body, stack trace,
 * username, email, or credential material of any kind.
 * node_id is a safe UUID reference (not a credential).
 */
export const trustedHomeAuditEvents = sqliteTable('trusted_home_audit_events', {
  id: text('id').primaryKey(),
  occurred_at: text('occurred_at').notNull(),
  action: text('action', {
    enum: [
      'trusted_home_settings_changed',
      'progress_push_enqueued',
      'progress_push_synced',
      'progress_push_abandoned',
      'progress_push_failed',
      'remote_progress_read_denied',
      'remote_progress_received',
      'playback_proxy_attempt',
      'invite_created',
      'invite_redeemed',
      'invite_redemption_denied',
      'invite_revoked',
      'relationship_established',
      'relationship_revoked',
      'relationship_credential_rotated',
      'sharing_grant_added',
      'sharing_grant_changed',
      'sharing_grant_removed',
      'sharing_access_denied',
      'credential_rotation_started',
      'credential_rotation_confirmed',
      'credential_rotation_failed',
      'remote_revocation_pending',
      'remote_revocation_confirmed',
      'remote_revocation_abandoned',
    ],
  }).notNull(),
  result: text('result', { enum: ['success', 'denied', 'skipped', 'error'] }).notNull(),
  reason_code: text('reason_code'),
  node_id: text('node_id'),
  context_json: text('context_json'),
  created_at: text('created_at').notNull(),
}, (t) => ({
  idx_occurred_at: index('idx_audit_occurred_at').on(t.occurred_at),
  idx_action: index('idx_audit_action').on(t.action),
  idx_node: index('idx_audit_node').on(t.node_id),
}))

export const remoteWatchProgress = sqliteTable('remote_watch_progress', {
  id: text('id').primaryKey(),
  source_node_id: text('source_node_id').notNull().references(() => nodes.id, { onDelete: 'cascade' }),
  remote_viewer_hash: text('remote_viewer_hash').notNull(),
  media_item_id: text('media_item_id').notNull().references(() => mediaItems.id, { onDelete: 'cascade' }),
  position_seconds: real('position_seconds').notNull().default(0),
  duration_seconds: real('duration_seconds'),
  watched: integer('watched').notNull().default(0),
  updated_at: text('updated_at').notNull(),
  client_event_id: text('client_event_id'),
  // Read-scoping safety rail: 'node' (aggregate) or 'user' (per-user opaque hash). Not part of unique index.
  viewer_identity_kind: text('viewer_identity_kind').notNull().default('node'),
  created_at: text('created_at').notNull(),
}, (t) => ({
  unique_viewer_media: uniqueIndex('idx_remote_progress_unique').on(t.source_node_id, t.remote_viewer_hash, t.media_item_id),
  idx_node: index('idx_remote_progress_node').on(t.source_node_id),
  idx_media: index('idx_remote_progress_media').on(t.media_item_id, t.source_node_id),
}))

/** Wave V: a time-limited authorization for one device to hold one offline copy of one file. */
export const downloadLeases = sqliteTable('download_leases', {
  id: text('id').primaryKey(),
  user_id: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  device_session_id: text('device_session_id').notNull().references(() => deviceSessions.id, { onDelete: 'cascade' }),
  media_item_id: text('media_item_id').notNull(),
  media_file_id: text('media_file_id').notNull(),
  library_id: text('library_id').notNull(),
  quality: text('quality').notNull(),
  size_bytes: integer('size_bytes').notNull(),
  sha256: text('sha256').notNull(),
  issued_at: integer('issued_at').notNull(),
  expires_at: integer('expires_at').notNull(),
  max_expires_at: integer('max_expires_at').notNull(),
  renewed_at: integer('renewed_at'),
  last_download_at: integer('last_download_at'),
  revoked_at: integer('revoked_at'),
  revoked_reason: text('revoked_reason'),
  /** Wave VI: set when the lease covers a prepared optimized artifact instead of the original file. */
  artifact_id: text('artifact_id'),
}, (t) => ({
  idx_device: index('download_leases_device_idx').on(t.device_session_id),
  idx_user: index('download_leases_user_idx').on(t.user_id),
}))

/** Wave VI: durable record of retiring the Home-wide federation token (never holds the token or any hash of it). */
export const legacyRetirements = sqliteTable('legacy_retirements', {
  id: text('id').primaryKey(),
  retired_at: integer('retired_at').notNull(),
  verified_at: integer('verified_at'),
  legacy_peers: integer('legacy_peers').notNull(),
  migrated_peers: integer('migrated_peers').notNull(),
  disconnected_peers: integer('disconnected_peers').notNull(),
})

/** Wave VI: a prepared, complete, seekable optimized copy of one file at one quality tier (server-private; fetched only through a lease). */
export const downloadArtifacts = sqliteTable('download_artifacts', {
  id: text('id').primaryKey(),
  media_item_id: text('media_item_id').notNull(),
  media_file_id: text('media_file_id').notNull(),
  library_id: text('library_id').notNull(),
  tier: text('tier').notNull(),
  status: text('status', { enum: ['preparing', 'ready', 'failed'] }).notNull(),
  source_size_bytes: integer('source_size_bytes').notNull(),
  source_mtime_ms: integer('source_mtime_ms'),
  size_bytes: integer('size_bytes'),
  sha256: text('sha256'),
  created_at: integer('created_at').notNull(),
  ready_at: integer('ready_at'),
  last_used_at: integer('last_used_at'),
  error_code: text('error_code'),
}, (t) => ({
  idx_file_tier: index('download_artifacts_file_tier_idx').on(t.media_file_id, t.tier),
  idx_status: index('download_artifacts_status_idx').on(t.status),
}))

/** Wave V Cast: a handoff of one title (and place) from a controller device to a receiver device of the same member. */
export const castHandoffs = sqliteTable('cast_handoffs', {
  id: text('id').primaryKey(),
  user_id: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  controller_session_id: text('controller_session_id').notNull().references(() => deviceSessions.id, { onDelete: 'cascade' }),
  receiver_session_id: text('receiver_session_id').notNull().references(() => deviceSessions.id, { onDelete: 'cascade' }),
  media_item_id: text('media_item_id').notNull(),
  state: text('state').notNull(),
  start_seconds: real('start_seconds').notNull(),
  audio_language: text('audio_language'),
  subtitle_language: text('subtitle_language'),
  position_seconds: real('position_seconds'),
  duration_seconds: real('duration_seconds'),
  command_seq: integer('command_seq').notNull().default(0),
  command_type: text('command_type'),
  command_value: real('command_value'),
  created_at: integer('created_at').notNull(),
  expires_at: integer('expires_at').notNull(),
  updated_at: integer('updated_at').notNull(),
}, (t) => ({
  idx_receiver: index('cast_handoffs_receiver_idx').on(t.receiver_session_id),
  idx_controller: index('cast_handoffs_controller_idx').on(t.controller_session_id),
}))
