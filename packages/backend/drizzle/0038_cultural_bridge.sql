-- Wave XI-A — Cultural Bridge (aravien.cultural-package v1 consumer). Additive only: nothing here alters an existing table.
-- AUTHORITATIVE state lives here and therefore travels with ordinary Home backups: the pinned trust root and key
-- approvals, the consumer state (cumulative revocation ledger, reinstatement acknowledgements, generation history).
-- A separate ledger anchor kept OUTSIDE the database detects a restored older Home. Imported cultural records are
-- re-importable data held as verified package files under the data directory, never in these tables.

-- Singleton bridge record. The Bridge is disabled by default: no row means disabled, nothing pinned, nothing imported.
CREATE TABLE `cultural_bridge` (
	`id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT 0 NOT NULL,
	`trust_root_json` text,
	`trust_pinned_at` text,
	`trust_pinned_by` text,
	`state_json` text,
	`rotation_proposal_json` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
-- One row per accepted generation. Content stays in the retained package files; this row binds them by hash.
CREATE TABLE `cultural_generations` (
	`generation` integer PRIMARY KEY NOT NULL,
	`manifest_sha256` text NOT NULL,
	`package_id` text NOT NULL,
	`key_id` text NOT NULL,
	`published_at` text NOT NULL,
	`expires_at` text,
	`file_digests_json` text NOT NULL,
	`record_counts_json` text NOT NULL,
	`imported_at` text NOT NULL,
	`imported_by` text
);
--> statement-breakpoint
-- Every import attempt and its first refusal code (bounded by housekeeping to the latest 500).
CREATE TABLE `cultural_import_events` (
	`id` text PRIMARY KEY NOT NULL,
	`at` text NOT NULL,
	`entry` text NOT NULL,
	`outcome` text NOT NULL,
	`code` text,
	`message` text,
	`generation` integer,
	`manifest_sha256` text,
	`actor_user_id` text
);
--> statement-breakpoint
CREATE INDEX `cultural_import_events_at` ON `cultural_import_events` (`at`);
