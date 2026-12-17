-- Wave XI-E: a member's own switch for published cultural context in Curator suggestions. Absent row = on (while the
-- Cultural Bridge is on). Removed with the member.
CREATE TABLE `cultural_member_settings` (
	`user_id` text PRIMARY KEY NOT NULL REFERENCES `users`(`id`) ON DELETE CASCADE,
	`use_in_suggestions` integer NOT NULL DEFAULT 1,
	`updated_at` text NOT NULL
);
