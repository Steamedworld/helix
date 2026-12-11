-- Wave IX — Intelligent Administration and Automation. Additive only: nothing here alters an existing table.
-- All tables hold derived or administrative-record data. Findings are conclusions drawn by fixed, versioned rules over
-- read-only probes; the ledgers record what an administrator was shown, approved and what then happened.

-- One row per problem (rule + subject). A recurring problem reopens its row, so its history is kept (occurrence, events).
CREATE TABLE `admin_findings` (
	`id` text PRIMARY KEY NOT NULL,
	`rule_id` text NOT NULL,
	`rule_version` integer NOT NULL,
	`subject_kind` text NOT NULL,
	`subject_id` text NOT NULL,
	`subject_label` text NOT NULL,
	`severity` text NOT NULL,
	`status` text NOT NULL,
	`title` text NOT NULL,
	`explanation` text NOT NULL,
	`facts_json` text NOT NULL,
	`remedies_json` text NOT NULL,
	`uncertainty_json` text NOT NULL,
	`observed_at` text NOT NULL,
	`first_seen_at` text NOT NULL,
	`last_seen_at` text NOT NULL,
	`observation_count` integer DEFAULT 1 NOT NULL,
	`occurrence` integer DEFAULT 1 NOT NULL,
	`verification` text DEFAULT 'current' NOT NULL,
	`snoozed_until` text,
	`acknowledged_at` text,
	`acknowledged_by` text,
	`ack_severity` text,
	`resolved_at` text,
	`resolved_by` text,
	`resolution` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `admin_findings_subject_uq` ON `admin_findings` (`rule_id`,`subject_kind`,`subject_id`);
--> statement-breakpoint
CREATE INDEX `admin_findings_status_idx` ON `admin_findings` (`status`,`severity`);
--> statement-breakpoint
CREATE TABLE `admin_finding_events` (
	`id` text PRIMARY KEY NOT NULL,
	`finding_id` text NOT NULL,
	`at` text NOT NULL,
	`kind` text NOT NULL,
	`actor_user_id` text,
	`detail_json` text NOT NULL,
	FOREIGN KEY (`finding_id`) REFERENCES `admin_findings`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `admin_finding_events_finding_idx` ON `admin_finding_events` (`finding_id`,`at`);
--> statement-breakpoint
-- What each rule last concluded, and whether every probe it depends on answered completely.
CREATE TABLE `admin_rule_state` (
	`rule_id` text PRIMARY KEY NOT NULL,
	`rule_version` integer NOT NULL,
	`last_evaluated_at` text NOT NULL,
	`last_complete_at` text,
	`last_status` text NOT NULL,
	`detail_json` text NOT NULL
);
--> statement-breakpoint
-- The administrative action ledger: previews, intent, execution and verified outcome. Never holds secrets.
CREATE TABLE `admin_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`action_id` text NOT NULL,
	`class` text NOT NULL,
	`status` text NOT NULL,
	`origin` text NOT NULL,
	`actor_user_id` text,
	`schedule_id` text,
	`finding_id` text,
	`target_id` text NOT NULL,
	`target_json` text NOT NULL,
	`target_fingerprint` text NOT NULL,
	`preview_json` text NOT NULL,
	`preview_hash` text NOT NULL,
	`preview_expires_at` text NOT NULL,
	`approval_id` text,
	`idempotency_key` text,
	`intent_at` text,
	`started_at` text,
	`finished_at` text,
	`outcome_json` text,
	`verification_json` text,
	`error_code` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `admin_actions_approval_uq` ON `admin_actions` (`approval_id`) WHERE `approval_id` IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `admin_actions_idem_uq` ON `admin_actions` (`idempotency_key`) WHERE `idempotency_key` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `admin_actions_created_idx` ON `admin_actions` (`created_at`);
--> statement-breakpoint
CREATE INDEX `admin_actions_status_idx` ON `admin_actions` (`status`);
--> statement-breakpoint
-- Single-use approvals. Bound to administrator, authorization context, action, preview hash, target and its fingerprint.
CREATE TABLE `admin_approvals` (
	`id` text PRIMARY KEY NOT NULL,
	`preview_id` text NOT NULL,
	`user_id` text NOT NULL,
	`context_ref` text NOT NULL,
	`action_id` text NOT NULL,
	`preview_hash` text NOT NULL,
	`target_id` text NOT NULL,
	`target_fingerprint` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text,
	`invalidated_at` text,
	`invalidated_reason` text,
	FOREIGN KEY (`preview_id`) REFERENCES `admin_actions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `admin_approvals_preview_idx` ON `admin_approvals` (`preview_id`);
--> statement-breakpoint
CREATE TABLE `admin_job_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`job` text NOT NULL,
	`trigger` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`outcome` text NOT NULL,
	`detail_json` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `admin_job_runs_job_idx` ON `admin_job_runs` (`job`,`started_at`);
--> statement-breakpoint
-- Detailed diagnostic samples (30 days) and their daily aggregates (180 days). Bounded by the retention pruner.
CREATE TABLE `admin_samples` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`metric` text NOT NULL,
	`at` text NOT NULL,
	`value` real NOT NULL
);
--> statement-breakpoint
CREATE INDEX `admin_samples_metric_idx` ON `admin_samples` (`metric`,`at`);
--> statement-breakpoint
CREATE TABLE `admin_trends` (
	`metric` text NOT NULL,
	`day` text NOT NULL,
	`min` real NOT NULL,
	`max` real NOT NULL,
	`avg` real NOT NULL,
	`n` integer NOT NULL,
	PRIMARY KEY (`metric`, `day`)
);
--> statement-breakpoint
CREATE TABLE `admin_state` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `admin_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
-- Explicitly registered backup destinations. Never discovered, never inferred.
CREATE TABLE `admin_backup_destinations` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`kind` text NOT NULL,
	`path` text NOT NULL,
	`marker_id` text NOT NULL,
	`device_id` text NOT NULL,
	`mount_point` text,
	`registered_by` text NOT NULL,
	`registered_at` text NOT NULL,
	`last_checked_at` text,
	`last_status` text,
	`removed_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `admin_backup_dest_path_uq` ON `admin_backup_destinations` (`path`) WHERE `removed_at` IS NULL;
--> statement-breakpoint
CREATE TABLE `admin_backups` (
	`id` text PRIMARY KEY NOT NULL,
	`destination_id` text NOT NULL,
	`name` text NOT NULL,
	`created_at` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`schema_revision` text,
	`app_revision` text,
	`manifest_sha256` text NOT NULL,
	`verified_at` text,
	`verify_status` text,
	`verify_detail_json` text,
	`rehearsed_at` text,
	`rehearsal_status` text,
	`rehearsal_detail_json` text,
	`created_by` text,
	FOREIGN KEY (`destination_id`) REFERENCES `admin_backup_destinations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `admin_backups_name_uq` ON `admin_backups` (`destination_id`,`name`);
--> statement-breakpoint
-- Owner-configured maintenance schedules. None exist by default; scheduling is off until the owner configures it.
CREATE TABLE `admin_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`action_id` text NOT NULL,
	`target_id` text NOT NULL,
	`target_json` text NOT NULL,
	`interval_hours` integer NOT NULL,
	`window_json` text NOT NULL,
	`budget_json` text NOT NULL,
	`enabled` integer DEFAULT 0 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`next_run_at` text,
	`last_run_at` text,
	`last_outcome` text,
	`qualification_hash` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `admin_digests` (
	`id` text PRIMARY KEY NOT NULL,
	`week_start` text NOT NULL,
	`created_at` text NOT NULL,
	`body_json` text NOT NULL,
	`read_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `admin_digests_week_uq` ON `admin_digests` (`week_start`);
