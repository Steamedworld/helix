-- Wave III Phase 4 — HDR awareness for the playback decision. Additive only (nullable columns).
--   media_streams.hdr_format  'hdr10' | 'hlg' | 'dolby_vision' | null  (null = SDR or unknown)
--   media_streams.bit_depth   8 / 10 / 12 when reported by ffprobe
ALTER TABLE `media_streams` ADD `hdr_format` text;--> statement-breakpoint
ALTER TABLE `media_streams` ADD `bit_depth` integer;
