-- Wave V Phase 3 — Helix Offline. Additive only: nothing existing is rewritten or dropped.
-- Playback permission never implies download permission: `can_download` defaults to 0 for every existing and new grant.
ALTER TABLE `library_permissions` ADD `can_download` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE TABLE `download_leases` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`device_session_id` text NOT NULL,
	`media_item_id` text NOT NULL,
	`media_file_id` text NOT NULL,
	`library_id` text NOT NULL,
	`quality` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`issued_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`max_expires_at` integer NOT NULL,
	`renewed_at` integer,
	`last_download_at` integer,
	`revoked_at` integer,
	`revoked_reason` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`device_session_id`) REFERENCES `device_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `download_leases_device_idx` ON `download_leases` (`device_session_id`);--> statement-breakpoint
CREATE INDEX `download_leases_user_idx` ON `download_leases` (`user_id`);
