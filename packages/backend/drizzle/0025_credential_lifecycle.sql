-- Wave III Phase 2 — relationship credential lifecycle. Additive only (audit table rebuilt, rows copied).
--
-- Rotation is a two-phase, recovery-safe protocol. The source keeps the current credential valid
-- until the *new* credential has been used once to confirm (bounded window, 15 minutes), then
-- swaps atomically; an unconfirmed rotation simply expires and the old credential stays in force.
--   nodes.pending_credential_hash / pending_credential_expires_at   source: proposed credential
--   nodes.credential_rotated_at                                      source: last confirmed rotation
--   nodes.pending_token_encrypted / rotation_state / rotation_started_at   viewer: new credential awaiting confirmation
-- pending_remote_revocations: a disconnect whose source could not be told yet. Bounded retry; the
-- credential is kept encrypted only until the revocation is confirmed or abandoned.
ALTER TABLE `nodes` ADD `pending_credential_hash` text;--> statement-breakpoint
ALTER TABLE `nodes` ADD `pending_credential_expires_at` integer;--> statement-breakpoint
ALTER TABLE `nodes` ADD `credential_rotated_at` integer;--> statement-breakpoint
ALTER TABLE `nodes` ADD `pending_token_encrypted` text;--> statement-breakpoint
ALTER TABLE `nodes` ADD `rotation_state` text;--> statement-breakpoint
ALTER TABLE `nodes` ADD `rotation_started_at` integer;--> statement-breakpoint
CREATE INDEX `idx_nodes_pending_credential_hash` ON `nodes` (`pending_credential_hash`);
--> statement-breakpoint
CREATE TABLE `pending_remote_revocations` (
  `id` text PRIMARY KEY NOT NULL,
  `home_name` text NOT NULL,
  `base_url` text NOT NULL,
  `credential_encrypted` text,
  `state` text NOT NULL DEFAULT 'pending' CHECK(`state` IN ('pending','confirmed','abandoned')),
  `attempts` integer NOT NULL DEFAULT 0,
  `next_attempt_at` integer NOT NULL,
  `last_error_code` text,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_pending_revocations_due` ON `pending_remote_revocations` (`state`, `next_attempt_at`);
--> statement-breakpoint
CREATE TABLE `trusted_home_audit_events_new` (
  `id` text PRIMARY KEY,
  `occurred_at` text NOT NULL,
  `action` text NOT NULL
    CHECK(`action` IN (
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
      'remote_revocation_abandoned'
    )),
  `result` text NOT NULL CHECK(`result` IN ('success','denied','skipped','error')),
  `reason_code` text,
  `node_id` text,
  `context_json` text,
  `created_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `trusted_home_audit_events_new` SELECT `id`, `occurred_at`, `action`, `result`, `reason_code`, `node_id`, `context_json`, `created_at` FROM `trusted_home_audit_events`;
--> statement-breakpoint
DROP TABLE `trusted_home_audit_events`;
--> statement-breakpoint
ALTER TABLE `trusted_home_audit_events_new` RENAME TO `trusted_home_audit_events`;
--> statement-breakpoint
CREATE INDEX `idx_audit_occurred_at` ON `trusted_home_audit_events`(`occurred_at`);
--> statement-breakpoint
CREATE INDEX `idx_audit_action` ON `trusted_home_audit_events`(`action`);
--> statement-breakpoint
CREATE INDEX `idx_audit_node` ON `trusted_home_audit_events`(`node_id`);
