-- Wave VI Phase 2 — optimized download artifacts. Additive only: nothing existing is rewritten or dropped.
-- An artifact is a COMPLETE, seekable MP4 prepared on the Home for one (source file, quality tier). It is never a live stream.
CREATE TABLE `download_artifacts` (
	`id` text PRIMARY KEY NOT NULL,
	`media_item_id` text NOT NULL,
	`media_file_id` text NOT NULL,
	`library_id` text NOT NULL,
	`tier` text NOT NULL,
	`status` text NOT NULL,
	`source_size_bytes` integer NOT NULL,
	`source_mtime_ms` integer,
	`size_bytes` integer,
	`sha256` text,
	`created_at` integer NOT NULL,
	`ready_at` integer,
	`last_used_at` integer,
	`error_code` text
);--> statement-breakpoint
CREATE INDEX `download_artifacts_file_tier_idx` ON `download_artifacts` (`media_file_id`,`tier`);--> statement-breakpoint
CREATE INDEX `download_artifacts_status_idx` ON `download_artifacts` (`status`);--> statement-breakpoint
ALTER TABLE `download_leases` ADD `artifact_id` text;
