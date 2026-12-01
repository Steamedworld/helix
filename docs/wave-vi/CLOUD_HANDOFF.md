# Cloud lane handoff to the local lane

Branch `claude/wave-vi-reliability`. Verified remote revision, qualification results and checksums are in the "Verification record" at the end (filled at push time).

## Files and modules changed
- Backend: `services/downloadArtifacts.ts`, `services/downloads.ts`, `routes/downloads.ts`, `routes/nodes.ts` (legacy retirement), `services/cast.ts`, `routes/cast.ts`, `db/schema.ts`, `server.ts`, `services/federation/trustedHomeReleaseCheck.ts`.
- Frontend: `HelixPlayer.tsx` (recovery deadline), `MediaDetail.tsx` (single resume prompt).
- Kotlin: `core-offline` (`DownloadManager`, `OfflineApi`, `TrackSelector`, `Model`, `MediaVault`, positions), `core-cast` (`Receiver`, `AdapterStatus`), `core-network` (artifact error mapping).
- Build: Gradle wrapper checksum, `gradle/verification-metadata.xml`.

## Migrations (additive, no destructive step)
- **0032** `download_artifacts` table; `download_leases.artifact_id` (nullable).
- **0033** `legacy_retirements` table.

## Download preparation API
- `GET /downloads/capabilities` lists `qualities` (original, high, balanced, saver) with `available`, `maxHeight`, `note`.
- `GET /downloads/estimate?mediaItemId=` returns `tiers[{id, estimatedBytes, ready, actualBytes}]`. Estimates are bitrate x duration, capped at the original size; `null` when duration is unknown.
- `POST /downloads/authorize {mediaItemId, quality}`: **200** lease for `original` or a ready artifact; **202** `{state:"preparing", artifactId, retryAfterSeconds}` for an optimized tier being built on the Home. Errors: `artifact_storage_full`, `artifact_prepare_failed`, unavailable tier (400), federated item (disabled).
- `GET /downloads/artifacts/:id` status of a preparation.
- A lease binds to the artifact's exact size and SHA-256; bytes only via `GET /downloads/:id/file` (device bearer; Range supported). No live-URL downloads.

## Quality tiers
original = untouched file; high <=1080p 6000+192 kbps; balanced <=720p 2500+128; saver <=480p 900+96. Never upscaled. H.264/AAC MP4 `+faststart`, up to 3 audio tracks. Cache budget `HELIX_ARTIFACT_CACHE_MB` (20480), jobs `HELIX_ARTIFACT_JOBS` (1), eviction LRU, never under a live lease.

## Offline audio and subtitles
`GET /downloads/:id/tracks` returns audio and subtitle lists with `available`/reason; `GET /downloads/:id/subtitles/:streamId` returns WebVTT (text codecs only; image subtitles are reported unsupported, never silently dropped). `DownloadManager` stores them with the copy; `TrackPreferences` and `TrackSelector` pick audio/subtitle by language and mode.

## Receiver adapters and external grants
`GET /cast/receivers?details=1[&includeUnavailable=1]`, `GET /cast/adapters`. `POST /cast/external-grant` with `receiverKind` is 409 `receiver_not_configured` unless that family is configured; `helix_tv` and `dlna` never get external grants; `google_cast` needs `HELIX_CAST_APP_ID` (owner-registered, 8 hex) and still has no sender (BLOCKED). Grants stay 10 minutes, file-scoped, session-bound.

## Legacy credential retirement
`GET /nodes/legacy-migration` reports per peer; `POST .../retire` (admin) retires the Home-wide credential only when a verified scoped replacement exists and records it in `legacy_retirements`; `POST .../verify-retired` confirms the old credential is rejected over real HTTP. Audit actions were not extended (DB CHECK).

## Dependency verification
`clients/android/gradle/verification-metadata.xml` (SHA-256, trust-on-first-use) plus `distributionSha256Sum`. The wrong-checksum/tamper negative test is **NOT_RUN** (recorded blocker: killed when the Gradle worker restarted); the local lane verified the wrapper checksum from an empty Gradle home and should run the tamper test (edit one hash, expect "Dependency verification failed").

## Remaining Android integration (local lane)
1. **Quality selection UI**: call `capabilities` and `estimate`, show per-tier size, request with `quality`.
2. **Preparation status**: on `Preparing`, show "Preparing on your Home"; `DownloadManager` already parks the item with `nextPollAt`; drive `runQueue()` from the background worker and surface `Reason.PREPARING / STORAGE_FULL_HOME / PREPARE_FAILED`.
3. **Offline tracks**: read `DownloadRecord.audioTracks/subtitleTracks/unsupportedTracks`; serve saved WebVTT to Media3 as side-loaded subtitles; honest copy for unsupported tracks.
4. **Background execution**: run `DownloadManager.runQueue()` + `syncLeases()` + `OfflineSync.syncAll()` from a WorkManager worker (unique work, network-required constraint, optional Wi-Fi-only/charging constraints from preferences), with a foreground-service notification while transferring. Do not use Media3 DownloadService (the transport is lease/Range based with SHA-256 verification).
5. **D-3 vault**: construct `MediaVault(AndroidKeystoreCipher)` and pass `vault = ` (and `positions = FileLocalPositions(root)`) in `OfflineHub`/`AppContainer`; `fileFor()` returns null when a vault is set, so offline playback must use a Media3 `DataSource` over `DownloadManager.openMedia(record)` (`readAt(position, buf, off, len)`, `length`). Existing unencrypted copies are not migrated: re-download or add a one-off encrypt pass.
6. **D-1 resume**: build `OfflineProgressRecorder(queue, positions)` and start offline playback at `resumePosition(profile, itemId)`.
7. D-2 stale detail/home after playback (app-mobile) and the Downloads UI.
Do not edit what the cloud lane owns (backend, shared, release gate) without asking.

## Known limitations
See `KNOWN_LIMITATIONS.md`.

## Verification record
- Qualified candidate: `5999e39f` (tested by the full release gate at `9a092068`; the only later commit changes docs). Gate result: RELEASE CHECK PASS, 26 Wave V gates preserved plus 6 Wave VI gates (offline_quality_artifacts, connect_receivers_and_adapters, legacy_credential_retirement, migration_upgrade_integrity, credential_scope_separation, gradle_dependency_integrity).
- Included in that run: typecheck, lint, production build, full backend suite, full frontend suite (118), Kotlin JVM suites, real-Home client tests, Android build (mobile and TV assembleDebug, lintDebug, Android unit tests), Chromium qualification 30/30, Trusted Home smoke harness (12 checks), log-leakage scan.
- Dependency tamper (wrong checksum) test: NOT_RUN (blocker: the Gradle worker was killed on restart in this container). Verification metadata and wrapper checksum are present and enforced on every build here.
- Physical beta admission P1-P9: NOT_RUN. No physical device was used by the cloud lane.
- Unsigned/debug APKs built from the clean tree at `5999e39f` (do not contain the local lane fixes or the vault wiring): /mnt/project-files/helix-wave-vi/apks/ (SHA256SUMS, BUILD_INFO). These are cloud-candidate artifacts, not the integrated candidate; rebuild after integration.
