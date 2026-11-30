-- Wave II Phase 3 — living media library. Additive only; no existing rows rewritten.
--
-- media_files.mtime_ms: change detection on rescan (NULL for files indexed before this
--   migration; the first rescan records it without treating the file as changed).
-- media_items.locked_fields: JSON array of fields edited by hand; providers never overwrite them.
-- media_genres / media_people: genres and credits (previously discarded after enrichment).
-- collections / collection_items: manual and smart collections (private or household).
-- media_search: FTS5 index derived from the tables above; rebuildable at any time.
ALTER TABLE `media_files` ADD COLUMN `mtime_ms` integer;
--> statement-breakpoint
ALTER TABLE `media_items` ADD COLUMN `locked_fields` text;
--> statement-breakpoint
CREATE TABLE `media_genres` (
  `media_item_id` text NOT NULL,
  `genre` text NOT NULL,
  PRIMARY KEY (`media_item_id`, `genre`),
  FOREIGN KEY (`media_item_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_media_genres_genre` ON `media_genres` (`genre`);
--> statement-breakpoint
CREATE TABLE `media_people` (
  `id` text PRIMARY KEY NOT NULL,
  `media_item_id` text NOT NULL,
  `name` text NOT NULL,
  `role` text NOT NULL,
  `character` text,
  `sort_order` integer DEFAULT 0 NOT NULL,
  FOREIGN KEY (`media_item_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_media_people_item` ON `media_people` (`media_item_id`, `sort_order`);
--> statement-breakpoint
CREATE INDEX `idx_media_people_name` ON `media_people` (`name`);
--> statement-breakpoint
CREATE TABLE `collections` (
  `id` text PRIMARY KEY NOT NULL,
  `owner_user_id` text,
  `name` text NOT NULL,
  `description` text,
  `kind` text DEFAULT 'manual' NOT NULL,
  `rules_json` text,
  `visibility` text DEFAULT 'private' NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_collections_owner` ON `collections` (`owner_user_id`);
--> statement-breakpoint
CREATE TABLE `collection_items` (
  `collection_id` text NOT NULL,
  `media_item_id` text NOT NULL,
  `position` integer NOT NULL,
  `added_at` text NOT NULL,
  PRIMARY KEY (`collection_id`, `media_item_id`),
  FOREIGN KEY (`collection_id`) REFERENCES `collections`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`media_item_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE VIRTUAL TABLE `media_search` USING fts5(
  media_item_id UNINDEXED,
  title,
  original_title,
  overview,
  genres,
  people,
  tokenize = 'unicode61 remove_diacritics 2'
);
