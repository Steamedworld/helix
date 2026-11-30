-- Wave III Phase 1 — source-controlled sharing. Additive only (audit table is rebuilt, rows copied).
--
-- peer_library_grants: which local libraries a scoped (invitation-established) Trusted Home
-- may use. No row = no access. A relationship credential never implies catalog access.
--   can_view  discover the library and read item metadata/artwork
--   can_play  stream media and exchange watch progress (always implies can_view)
-- Legacy Home-wide-token pairing is unaffected (it remains unscoped; see docs/wave-iii/SHARING.md).
CREATE TABLE `peer_library_grants` (
  `node_id` text NOT NULL REFERENCES `nodes`(`id`) ON DELETE CASCADE,
  `library_id` text NOT NULL REFERENCES `libraries`(`id`) ON DELETE CASCADE,
  `can_view` integer NOT NULL DEFAULT 1,
  `can_play` integer NOT NULL DEFAULT 0,
  `granted_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  PRIMARY KEY (`node_id`, `library_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_peer_grants_library` ON `peer_library_grants` (`library_id`);
--> statement-breakpoint
-- Tombstones remember their library so a scoped peer is only told about deletions in libraries
-- it may see (entity ids of unshared libraries are never disclosed). NULL for pre-existing rows.
ALTER TABLE `catalog_tombstones` ADD `library_id` text;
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
      'sharing_access_denied'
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
