# Wave IV · Phase 2 — Helix Mobile (phone)

Native Kotlin/Jetpack Compose/Media3 client in `clients/android/` (`app-mobile`, `android-common`, JVM cores).
No WebView. It talks only to the user's own Helix Home through the Phase 1 native API.

## What exists
- **Onboarding**: connect (https only; debug builds allow cleartext solely for 10.0.2.2/127.0.0.1/localhost), member picker, sign in, session restore from the encrypted token store.
- **Home**: Continue Watching, Recently Added, recommendations, watchlist, collections, remote-Home media with source indicators.
- **Library / Search**: library, kind and sort filters with paging; debounced search with kind and unwatched filters.
- **Details**: movie and series, seasons and episodes, watchlist, Play / Resume / Restart, mark watched/unwatched, clear progress.
- **Player** (`PlaybackController` over a `PlayerEngine` seam, `Media3Engine`): direct, remux and server-converted streams as decided by the Home; seek (native or restart mode with offset); audio and subtitle selection; audio focus; MediaSession (system controls); PiP only while actually playing; ViewModel-owned so rotation does not restart playback.
- **You**: watchlist, history, signed-in devices (individual revoke), switch member, sign out, disconnect Home.
- **Reliability**: progress is never written unless playback actually started; resume uses the last confirmed position; bounded recovery (2) then a Home-computed switch offer.

## Fix found while building
`GET /libraries` leaked the server `root_path` to ordinary members. Now redacted for non-admins (test in `nativeAuth.test.ts`).

## Verification
| Check | Result |
|---|---|
| core-data / core-playback JVM unit tests | PASS |
| Real-Home qualification (isolated Home, real mp4/mkv fixtures, 8 tests: sign-in, browse, search, shows, watchlist, household isolation, play/seek/resume/return with real Range fetch, never-started-no-progress, multi-track) | PASS |
| `:app-mobile:assembleDebug` | PASS (unsigned-release not built; debug key only) |
| Instrumented UI tests, emulator run, Keystore on device, PiP, real decoders, physical phone | **NOT_RUN** (no KVM/emulator/device in this environment) |

Honest limit: Compose screens are compile-verified and the playback logic is tested against a real Home, but nothing has rendered on an Android runtime here.
