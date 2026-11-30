-- Wave IV Phase 5 — cross-device progress continuity. Additive only (no data rewritten).
ALTER TABLE `watch_states` ADD `revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `watch_states` ADD `last_writer` text;
