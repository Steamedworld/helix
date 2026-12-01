# Offline download quality tiers (Wave VI Phase 2, backend)

Qualities: `original`, `high`, `balanced`, `saver`. (`optimized` and `reduced` from Wave V are gone; they were never available.)

| Tier | Max height | Video cap | Audio | Container |
|---|---|---|---|---|
| original | as stored | as stored | as stored | as stored |
| high | 1080p | 6000 kbps | AAC stereo 192 kbps | MP4, H.264, `+faststart` |
| balanced | 720p | 2500 kbps | AAC stereo 128 kbps | same |
| saver | 480p | 900 kbps | AAC stereo 96 kbps | same |

Heights are ceilings: sources are never upscaled. HDR sources are tone-mapped to SDR. Up to 3 audio tracks are carried (default first). Encoding is constrained CRF 23 with the cap above (software x264, `veryfast`).
Sizes shown to the user (`GET /api/v1/downloads/estimate?mediaItemId=`) are caps from this table (`duration x (video + audio) kbps`, +3 %) and never exceed the original; they are `null` when the title's duration is unknown. The real size is known once the copy is ready.

## Flow
1. `POST /downloads/authorize {mediaItemId, quality}` with a tier returns `202 {state:"preparing", artifactId, retryAfterSeconds}` and starts one bounded preparation.
2. `GET /downloads/artifacts/:id` reports `preparing | ready | failed` (only for users who may download that library).
3. Re-sending `authorize` once ready returns a lease bound to the artifact's exact size and SHA-256 (`download_leases.artifact_id`, migration 0032). The device downloads from the usual `/downloads/:lease/file` route, which serves the artifact with ranges.

## Safety and limits
- One preparation at a time (`HELIX_ARTIFACT_JOBS`), 4 h timeout (`HELIX_ARTIFACT_TIMEOUT_MIN`), cache budget 20 GB (`HELIX_ARTIFACT_CACHE_MB`). Over budget: idle unreferenced artifacts are evicted least-recently-used first; artifacts under a live lease are never evicted; otherwise `507 artifact_storage_full`.
- Artifacts live in `<data>/offline-artifacts/<uuid>.mp4` (0600, written as `.part` then renamed). Paths are never returned. Only files named like that, directly inside that directory, are ever deleted. Original media is never touched.
- Housekeeping runs at startup (interrupted preparations are failed) and hourly: removes artifacts whose source changed/vanished, failed ones after 1 h, idle ones after 48 h (`HELIX_ARTIFACT_IDLE_HOURS`), and orphan files.
- A source replaced while encoding or after is detected (size/mtime); the stale artifact is dropped and prepared again.
- Permissions are unchanged: native device only, `can_download` required, Trusted Home downloads still disabled, revocation and permission withdrawal end transfers for artifact leases exactly as for originals.

## Qualification
Backend tests (`downloadArtifacts.test.ts`, 8 incl. real ffmpeg) PASS. Client UI for tier choice and estimates, offline track selection, and device runs are NOT_RUN / pending (client work and local lane).
