-- Wave VIII Phase 1 — Helix Intelligence foundation. Additive only; every table is derived, disposable data.
-- intel_settings: admin configuration (disabled by default). intel_docs: versioned knowledge-document hashes.
-- intel_embeddings: vectors per (item, model). intel_disclosure_audit: counts and sizes of any request that
-- left the process for an approved LAN provider (never text, titles, queries or histories).
CREATE TABLE `intel_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `intel_docs` (
	`media_item_id` text PRIMARY KEY NOT NULL,
	`doc_version` integer NOT NULL,
	`doc_hash` text NOT NULL,
	`completeness` text NOT NULL,
	`built_at` text NOT NULL,
	FOREIGN KEY (`media_item_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `intel_embeddings` (
	`media_item_id` text NOT NULL,
	`model_key` text NOT NULL,
	`dims` integer NOT NULL,
	`vec` blob NOT NULL,
	`doc_hash` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY (`media_item_id`, `model_key`),
	FOREIGN KEY (`media_item_id`) REFERENCES `media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_intel_embeddings_model` ON `intel_embeddings` (`model_key`);
--> statement-breakpoint
CREATE TABLE `intel_disclosure_audit` (
	`id` text PRIMARY KEY NOT NULL,
	`at` text NOT NULL,
	`endpoint_label` text NOT NULL,
	`purpose` text NOT NULL,
	`items` integer NOT NULL,
	`bytes_sent` integer NOT NULL,
	`ok` integer NOT NULL
);
