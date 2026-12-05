-- Wave VIII Phase 3 — Personal Curator. Additive only.
-- intel_member_profiles: a member's PRIVATE taste profile, derived from their own viewing history only after they opt in.
-- It holds weights over themes, genres and creators (never titles or timestamps of viewing) and is valid only for the
-- exact validity key it was built under (member, authorised libraries, history revision, catalogue and classification
-- revisions, taxonomy version, consent). Opting out, resetting, or deleting the member removes it.
CREATE TABLE `intel_member_profiles` (
	`user_id` text PRIMARY KEY NOT NULL,
	`valid_key` text NOT NULL,
	`profile_json` text NOT NULL,
	`built_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
