-- Wave II Phase 4 — personal experience. Additive only.
--
-- watchlist: per-member list of titles to watch. Strictly personal: no route reads
-- another member's rows. Removed with the member or the media item.
CREATE TABLE `watchlist` (
  `user_id` text NOT NULL,
  `media_item_id` text NOT NULL,
  `added_at` text NOT NULL,
  PRIMARY KEY (`user_id`, `media_item_id`),
  FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`media_item_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_watchlist_user_added` ON `watchlist` (`user_id`, `added_at`);
