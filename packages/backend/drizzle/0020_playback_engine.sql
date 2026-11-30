-- Wave II Phase 2 — Helix intelligent playback engine.
--
-- media_streams: per-file stream inventory from ffprobe (embedded) plus sidecar
-- subtitle files discovered next to the media file. sidecar_filename is a bare
-- filename (no directory component) resolved against the media file's directory
-- at read time — never an arbitrary path.
--
-- media_files.probed_at / probe_status / bit_rate: probe bookkeeping. NULL probed_at
-- means "never probed"; the decision engine then falls back to filename-derived data.
--
-- user_preferences: per-user viewer preferences (JSON, validated server-side).
CREATE TABLE `media_streams` (
  `id` text PRIMARY KEY NOT NULL,
  `media_file_id` text NOT NULL,
  `stream_index` integer,
  `kind` text NOT NULL,
  `type_index` integer NOT NULL,
  `codec` text,
  `language` text,
  `title` text,
  `channels` integer,
  `width` integer,
  `height` integer,
  `bit_rate` integer,
  `is_default` integer DEFAULT 0 NOT NULL,
  `is_forced` integer DEFAULT 0 NOT NULL,
  `is_hearing_impaired` integer DEFAULT 0 NOT NULL,
  `source` text DEFAULT 'embedded' NOT NULL,
  `sidecar_filename` text,
  `created_at` text NOT NULL,
  FOREIGN KEY (`media_file_id`) REFERENCES `media_files`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_media_streams_file` ON `media_streams` (`media_file_id`,`kind`);
--> statement-breakpoint
ALTER TABLE `media_files` ADD COLUMN `probed_at` integer;
--> statement-breakpoint
ALTER TABLE `media_files` ADD COLUMN `probe_status` text;
--> statement-breakpoint
ALTER TABLE `media_files` ADD COLUMN `bit_rate` integer;
--> statement-breakpoint
CREATE TABLE `user_preferences` (
  `user_id` text PRIMARY KEY NOT NULL,
  `prefs_json` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
