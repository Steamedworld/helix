-- Wave IV Phase 1 — native device sessions (bearer access + rotating refresh credentials).
-- Additive only. Raw credentials are never stored: only SHA-256 hashes of 256-bit random values.
CREATE TABLE `device_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`device_name` text NOT NULL,
	`platform` text NOT NULL,
	`access_hash` text NOT NULL,
	`access_expires_at` integer NOT NULL,
	`refresh_hash` text NOT NULL,
	`prev_refresh_hash` text,
	`refresh_expires_at` integer NOT NULL,
	`absolute_expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`last_refreshed_at` integer,
	`revoked_at` integer,
	`revoked_reason` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `device_sessions_access_hash_unique` ON `device_sessions` (`access_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `device_sessions_refresh_hash_unique` ON `device_sessions` (`refresh_hash`);--> statement-breakpoint
CREATE INDEX `device_sessions_prev_refresh_idx` ON `device_sessions` (`prev_refresh_hash`);--> statement-breakpoint
CREATE INDEX `device_sessions_user_idx` ON `device_sessions` (`user_id`);
