-- Wave VIII Phase 2 — Media Constellations. Additive only.
-- intel_theme_assertions: derived, disposable. One row per (item, theme): an INFERRED assertion with its
--   evidence (verbatim snippets of the item's own stored metadata). Recomputed whenever doc_hash or the taxonomy
--   version changes; it never carries another item's data, so it needs no permission scope itself.
-- intel_theme_reviews / intel_edge_reviews: ADMINISTRATOR decisions. They are durable (not derived), survive every
--   rebuild, and always win over the classifier: a rejected assertion stays rejected, an accepted one is provenance 'admin'.
CREATE TABLE `intel_theme_assertions` (
	`media_item_id` text NOT NULL,
	`theme_id` text NOT NULL,
	`taxonomy_version` integer NOT NULL,
	`doc_hash` text NOT NULL,
	`strength` real NOT NULL,
	`evidence_json` text NOT NULL,
	`built_at` text NOT NULL,
	PRIMARY KEY (`media_item_id`, `theme_id`),
	FOREIGN KEY (`media_item_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_intel_assert_theme` ON `intel_theme_assertions` (`theme_id`, `strength`);
--> statement-breakpoint
CREATE TABLE `intel_classified` (
	`media_item_id` text PRIMARY KEY NOT NULL,
	`taxonomy_version` integer NOT NULL,
	`doc_hash` text NOT NULL,
	`built_at` text NOT NULL,
	FOREIGN KEY (`media_item_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `intel_theme_reviews` (
	`media_item_id` text NOT NULL,
	`theme_id` text NOT NULL,
	`decision` text NOT NULL,
	`reviewer_user_id` text,
	`at` text NOT NULL,
	PRIMARY KEY (`media_item_id`, `theme_id`),
	FOREIGN KEY (`media_item_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `intel_edge_reviews` (
	`a_id` text NOT NULL,
	`b_id` text NOT NULL,
	`relation` text NOT NULL,
	`decision` text NOT NULL,
	`reviewer_user_id` text,
	`at` text NOT NULL,
	PRIMARY KEY (`a_id`, `b_id`, `relation`),
	FOREIGN KEY (`a_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`b_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
