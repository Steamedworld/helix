-- Wave XI-B: administrator decisions linking a canonical cultural work (from a verified package) to a Helix catalogue
-- entry. Authoritative: a decision is never derived from titles or provider ids. No foreign key to media_items on
-- purpose: a decision about a deleted item is kept as history and simply produces nothing.
CREATE TABLE `cultural_mappings` (
	`id` text PRIMARY KEY NOT NULL,
	`work_id` text NOT NULL,
	`media_item_id` text NOT NULL,
	`decision` text NOT NULL CHECK (`decision` IN ('confirmed', 'rejected')),
	`decided_by` text,
	`decided_at` text NOT NULL,
	`evidence_json` text NOT NULL,
	`note` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cultural_mappings_pair` ON `cultural_mappings` (`work_id`, `media_item_id`);
--> statement-breakpoint
CREATE INDEX `cultural_mappings_item` ON `cultural_mappings` (`media_item_id`);
