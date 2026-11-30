-- Wave IV Phase 4 — TV/device pairing. Additive only. Codes and poll secrets are stored as SHA-256 hashes.
CREATE TABLE `device_pairings` (
	`id` text PRIMARY KEY NOT NULL,
	`code_hash` text NOT NULL,
	`poll_hash` text NOT NULL,
	`device_name` text NOT NULL,
	`platform` text NOT NULL,
	`status` text NOT NULL,
	`user_id` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`decided_at` integer,
	`consumed_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `device_pairings_code_hash_unique` ON `device_pairings` (`code_hash`);--> statement-breakpoint
CREATE INDEX `device_pairings_status_idx` ON `device_pairings` (`status`, `expires_at`);
