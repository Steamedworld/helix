# Release engineering (Wave V, Phase 5)

## Reproducible builds
- Toolchain: Gradle wrapper 8.14.3, JDK 21, Android platform 35, versions pinned in `clients/android` (`gradle/libs`/build files). Backend/frontend use the pnpm lockfile (`pnpm install --frozen-lockfile`).
- Build all artifacts from a clean, committed tree: `clients/android/scripts/package-apks.sh <outdir>`. It refuses a dirty tree (`ALLOW_DIRTY=1` marks a dev-only build as dirty) and writes `SHA256SUMS`, `BUILD_INFO.txt` and `BUILD_INFO.json` (revision, toolchain, per-APK SHA-256).
- File names carry the version and variant: `helix-{mobile,tv}-<version>-{debug,release-unsigned}.apk`.
- Verify: `sha256sum -c SHA256SUMS` and compare `revision` in `BUILD_INFO.json` with `git rev-parse HEAD`.
- **Not done (honest gaps):** Gradle `distributionSha256Sum` is not pinned (the checksum could not be fetched from this environment; add the value published on gradle.org), and Gradle dependency verification (`verification-metadata.xml`) is not generated. Both are Wave VI items. Byte-identical rebuilds are not claimed: APK timestamps and signing differ between builds.

## Test infrastructure
| Suite | Command | Needs |
|---|---|---|
| Backend | `pnpm --filter @helix/backend test` | ffmpeg for media suites |
| Frontend | `pnpm --filter @helix/frontend test` | none |
| Kotlin JVM | `cd clients/android && ./gradlew --no-daemon test` | JDK 21 |
| Kotlin vs real Home | `clients/android/scripts/qualify-real-home.sh` | pnpm install; starts an isolated Home with throw-away credentials |
| Android compile/lint | `./gradlew -PwithAndroid :app-mobile:assembleDebug :app-tv:assembleDebug :app-mobile:lintDebug` | ANDROID_HOME |
| Real Chromium | `pnpm --filter @helix/backend exec tsx tests/browser/browserQualification.ts` | Playwright/Chromium |
| Full gate | `pnpm --filter @helix/backend release-check:trusted-home` | all of the above |

Kotlin pitfall: JUnit silently skips `@Test` functions that return a non-Unit value (for example `= runBlocking { ... }` ending in an expression). Use `= runBlocking<Unit> { }` or a block body.
Maven Central/Google Maven can throttle (HTTP 429) on first run; retry after a pause.

## Release gate additions (Wave V)
`web_progress_revisions`, `playback_revocation`, `offline_authorization`, `cast_authorization`, `legacy_migration_report`, `apk_packaging_exact_revision`. Gates report NOT_RUN (never pass) when their tooling is missing. Physical-device checks are not part of the automated gate; see `physical-qualification/README.md`.

## Signing workflow (no key in this repository)
1. The owner generates a production keystore on an offline machine; it is never committed or uploaded to CI logs.
2. Build the unsigned release APKs with `package-apks.sh`.
3. Align and sign locally: `zipalign -p 4 in.apk aligned.apk` then `apksigner sign --ks <keystore> --out signed.apk aligned.apk`; verify with `apksigner verify --print-certs`.
4. Record the signing certificate SHA-256 in the release notes. Debug APKs use Android's throw-away debug key and are for development only. No Google Play publishing is part of this workflow.
Production signing status for Wave V: **not performed** (no production key exists here).

## Staging upgrade procedure (migrations 0024–0031)
All migrations in this range are additive (new tables/columns); none drops or rewrites data.
1. Stop the Home; copy the SQLite database (`DB_PATH`) **and** the encryption key (`.helix_key` or `HELIX_ENCRYPTION_KEY`) to backup storage.
2. Deploy the new build to staging; migrations apply at startup (0029 adds `watch_state.revision`, 0030 `can_download` + `download_leases`, 0031 cast columns + `cast_handoffs`).
3. Check: admin sign-in, a library scan, web playback, `/api/v1/nodes/legacy-migration` report, one native sign-in, one download lease (after granting Download on a library), one cast receiver listing.
4. Defaults after upgrade: downloads off for every library, cast receivers off for every device.
5. Rollback: restore the backup pair (database + key). Older code tolerates the extra tables/columns, so a code-only rollback is also safe; restoring an older database rolls federation relationships back with it (see `docs/TRUSTED_HOME.md`).
Production admission requires a staging run of this procedure with evidence; it has not been done here.

## Kotlin test audit
Declared `@Test` counts were compared with executed counts per module. The only differences are the opt-in `real-home` tests (auth 4, playback 5, offline 3, cast 1), which run through `qualify-real-home.sh`. No test is silently skipped.
