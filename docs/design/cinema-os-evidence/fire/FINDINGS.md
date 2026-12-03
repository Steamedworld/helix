# Helix Cinema OS — Fire tablet final review (frontend only)

## Source revisions

| Revision | Role |
|---|---|
| 2e3f0e7a | Round 1 (2026-12-02). Four blocking defects found; see `round-1-2e3f0e7a/README.md`. |
| acecea0d | Fixes for the four round-1 defects. Not tested on its own; superseded by 4c0bfb77. |
| 4c0bfb77 | Final candidate (acecea0d plus status-bar scrim, DEMO chip placement, review menu sizing, multi-season fixture). Round 2, this report. |

## Round-2 APK

- Built from a detached checkout at 4c0bfb77b8ce75402aca1383a76915e5d74d70c9 with `./gradlew clean :app-mobile:assembleDebug -PwithAndroid` (JDK 21, no workaround; `copyDemoAssets` ran inside the clean build).
- aapt: package `app.helix.mobile.cinema`, label "Helix Cinema OS (demo)", version 0.4.0-dev-cinema-demo (4000), launcher `app.helix.mobile.cinema.CinemaPhoneActivity`.
- Packaged: `assets/fixtures.json`, `assets/artIndex.json`, 47 `assets/art/**.jpg`, 8 fonts (`res/font/`: Geist Mono ×2, Hanken Grotesk ×5, Roboto numbers).
- sha256 `098d84b038f10c69b5f1bf9d730aabaf5650ef238644cc76b53b275c3591e79a`. The installed `base.apk`, pulled back from the device, has the same hash.
- The cloud reference build (570173bd…316d) differs byte-wise, which was expected (different build host).

## Device

Amazon Fire KFRASWI (Fire 8 class), Android 11 (API 30), 800×1280 px, 213 dpi: 600×960 dp portrait, 960×600 dp landscape.

## Method and device hygiene

- Installed with `adb install -r` only. Nothing was uninstalled; no `pm clear`; no `logcat -c`. `am force-stop` / `am start -S` were used only on `app.helix.mobile.cinema`.
- `app.helix.mobile` (qualified Wave VI app) was untouched: lastUpdateTime is still 2026-12-01 12:37:48. Orbified and other apps were untouched.
- Settings changed temporarily and restored exactly:
  - Rotation for the landscape pass: baseline accelerometer_rotation=1, user_rotation=0.
  - `secure immersive_mode_confirmations`: baseline was an empty string. It was set by tapping OK on Android's first-run full-screen hint, which blocks all touches during Screening.
- Interaction was driven over adb (uiautomator node bounds + `input tap/swipe`). Screenshots were taken with `screencap`, recordings with `screenrecord`.
- Crash count over the observed window (device time 12-03 07:47:41 – 08:21:39, read with `logcat -d -T`):
  - 0 `FATAL EXCEPTION` and 0 ANR for `app.helix.mobile.cinema`.
  - 0 entries in the crash buffer.
  - The full log is not included because it contains other apps' data.

## Layout of this folder

- `gallery/` contains a JPEG (quality 78, native size, long edge ≤1280 px) of every round-2 screenshot, with the same base name as the raw PNG.
- `RAW-INDEX.tsv` lists the raw round-2 pack (79 PNG screenshots, 2 MP4 recordings) with byte size and sha256. The raw pack is not committed: it stays on the review workstation at `data/wave-vii-evidence/fire-final-review/round-2-4c0bfb77/` (gitignored), so that copy can be checked against this index.
- `round-1-2e3f0e7a/README.md` covers round 1, whose original captures are lost.

## Results (file prefixes below refer to gallery/*.jpg and the raw index)

| # | Item | Portrait | Landscape | Evidence |
|---|---|---|---|---|
| 1 | Clean APK launches with bundled assets | PASS (3/3 cold launches) | PASS (3/3) | r2-01, r2-02, r2-101, r2-102 |
| 2 | Artwork matches title (Inspector, Downloads) | PASS: 7 Inspector opens, 6 Downloads switches incl. lease expiring ×3 | PASS: 7 in-place switches in the docked Inspector (the round-1 failure case), 6 Downloads switches | r2-10-*, r2-11-*, r2-20-*, r2-110-*, r2-130-* |
| 3 | Back: Inspector first, tabs → Home, Home exits | PASS ×3: Back closes the side sheet and stays on Library, then Library/Explore/Offline/You → Home, Home → exits | PASS ×3 for tabs → Home and Home → exits. See note A | r2-30, r2-31, r2-140 |
| 4 | Screening: no forced rotation, controls clear the nav bar, transport works, return | PASS: stays ROTATION_0 with user_rotation 0; system bars hidden; Subtitles sheet opens; pause holds 3 s; +10/−10 exact; return via arrow and system Back lands on Home in portrait | PASS: stays ROTATION_90; Audio/Quality/Source sheets open; pause holds; +10 exact; return lands on Home | r2-40…r2-51, r2-150…r2-153; recordings r2-portrait-screening.mp4 and r2-landscape-screening.mp4 (raw pack only, see RAW-INDEX.tsv) |
| 5 | Status-bar scrim | PASS, see note B | PASS, see note B | r2-60, r2-61, r2-62, r2-160, r2-161 |
| 6 | DEMO chip | PASS: hidden on Screening (the player shows its own PLAYBACK SIMULATED label, uncovered); elsewhere at y 45–61 px, below the ~32 px status bar | PASS | r2-40, r2-150, r2-60 |
| 7 | Landscape review menu reachable and fits | n/a | PASS: scrolls to its last control (Go offline); stays within the window above the navigation bar | r2-120, r2-121 |
| 8 | Multi-season (Tidewater, `--ez multi_season true`) | PASS: S1/S2 chips; S2 opens first; switching changes the list; S1 all Watched; S2 E2 "28 min left"; Resume reads S2 E2; Harbour Line has no chips | PASS (chips are below the fold in the docked pane; scroll to reach them) | r2-70…r2-72, r2-170…r2-172 |

**Note A (landscape Back with the Inspector).** At 960 dp the Inspector is a docked pane that opens automatically on the first title, not a sheet. System Back from Library therefore goes straight to Home; there is no separate "close Inspector" step. This is consistent with the docked layout but differs from portrait. It is recorded as a behaviour difference, not a failure.

**Note B (scrim).** It is a gradient, not an opaque bar. Under the status bar, content is dimmed (a white title measured about 100/255 luminance) and the status icons stay clearly legible. Faint content still shows through behind the icons.

## Remaining deviations and limitations

- Tidewater (the multi-season fixture) deliberately reuses The Quiet Ledger's artwork (`DemoSource.kt`, documented in code). A reviewer will see a man in an office for a tidal-barrier series. This is not a stale-image defect.
- Landscape: page content scrolls under the translucent navigation bar (the bottom of the docked Inspector and grid sit behind the nav buttons). Minor; also present in round 1.
- Portrait: the Inspector is a modal side sheet, so tapping a grid tile behind it dismisses the sheet rather than switching titles. Switching titles needs a second tap.
- Android's first-run "swipe down to exit full screen" hint appears on first Screening and blocks touches until OK is tapped. This is platform behaviour, but it will appear on any fresh device.
- `am start -W` reported TotalTime 413095 ms for one landscape launch, which does not match the call's actual duration. It is treated as a stale launch record, not a measurement. No launch-time claims are made.
- Not run: the TV app (no TV hardware), the Amazon ATROWI and the Lenovo tablet (not part of this brief), web and desktop, real backend services (out of scope).
- Round-1 original captures are lost (see `round-1-2e3f0e7a/README.md`).

## Integrity

`SHA256SUMS` in this folder covers every committed file under it. Verify with `sha256sum -c SHA256SUMS` from this directory. The raw pack is verified against `RAW-INDEX.tsv`.
