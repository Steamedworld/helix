-- Wave II Phase 5 amendment — Trusted Home invitation credential lifecycle. Additive only.
--
-- An invitation is temporary authorisation to establish trust. Redeeming it creates a
-- *relationship* with its own credential, stored on the source Home as the peer's
-- nodes row (federation_token_hash = SHA-256 of a 256-bit random credential).
--
-- nodes.pairing_origin           NULL (legacy/manual), 'invite' (viewer side) or 'inbound_invite' (source-side peer)
-- nodes.credential_issued_at     when the relationship credential was issued (source side, ms)
-- nodes.credential_confirmed_at  first successful authenticated request (closes the recovery window)
-- nodes.relationship_revoked_at  relationship revoked: credential no longer authenticates
-- nodes.redemption_recoveries    bounded count of lost-response recoveries
-- trusted_home_invites.redeemed_node_id / redemption_proof_hash  bind a redemption to its redeemer
ALTER TABLE `nodes` ADD `pairing_origin` text;--> statement-breakpoint
ALTER TABLE `nodes` ADD `credential_issued_at` integer;--> statement-breakpoint
ALTER TABLE `nodes` ADD `credential_confirmed_at` integer;--> statement-breakpoint
ALTER TABLE `nodes` ADD `relationship_revoked_at` integer;--> statement-breakpoint
ALTER TABLE `nodes` ADD `redemption_recoveries` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `trusted_home_invites` ADD `redeemed_node_id` text;--> statement-breakpoint
ALTER TABLE `trusted_home_invites` ADD `redemption_proof_hash` text;--> statement-breakpoint
CREATE INDEX `idx_nodes_federation_token_hash` ON `nodes` (`federation_token_hash`);
--> statement-breakpoint
-- The audit table's CHECK constraint lists the allowed actions; SQLite cannot alter a CHECK,
-- so the table is rebuilt with the extended vocabulary and every existing row is copied.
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
      'relationship_credential_rotated'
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
