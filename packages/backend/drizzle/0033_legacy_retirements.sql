-- Wave VI Phase 4 — durable record of retiring the Home-wide federation token. Additive only.
-- Holds counts and times only: never the token, a hash of it, a peer address or a name.
CREATE TABLE `legacy_retirements` (
	`id` text PRIMARY KEY NOT NULL,
	`retired_at` integer NOT NULL,
	`verified_at` integer,
	`legacy_peers` integer NOT NULL,
	`migrated_peers` integer NOT NULL,
	`disconnected_peers` integer NOT NULL
);
