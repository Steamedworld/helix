-- Wave V Phase 4 — local-first Helix Cast. Additive only.
ALTER TABLE `device_sessions` ADD `cast_receiver` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `device_sessions` ADD `cast_seen_at` integer;--> statement-breakpoint
ALTER TABLE `device_sessions` ADD `cast_auto_accept` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE TABLE `cast_handoffs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`controller_session_id` text NOT NULL,
	`receiver_session_id` text NOT NULL,
	`media_item_id` text NOT NULL,
	`state` text NOT NULL,
	`start_seconds` real NOT NULL,
	`audio_language` text,
	`subtitle_language` text,
	`position_seconds` real,
	`duration_seconds` real,
	`command_seq` integer DEFAULT 0 NOT NULL,
	`command_type` text,
	`command_value` real,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`controller_session_id`) REFERENCES `device_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`receiver_session_id`) REFERENCES `device_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `cast_handoffs_receiver_idx` ON `cast_handoffs` (`receiver_session_id`);--> statement-breakpoint
CREATE INDEX `cast_handoffs_controller_idx` ON `cast_handoffs` (`controller_session_id`);
