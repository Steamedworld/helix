# Device qualification: Amazon Fire tablet KFRASWI, 2026-12-01 (integrated build)

## Run identity
- Device: Amazon KFRASWI, Fire OS 8.3.3.8, Android 11 (API 30), arm64-v8a, 800x1280 at 213 dpi.
- App: `app.helix.mobile` 0.4.0-dev **debug**. Another project's idle qualification app was on the tablet and was left untouched.
- Home: throw-away, loopback only, reached over `adb reverse` (plain HTTP). Synthetic accounts and ffmpeg test media.
- "Offline" means the Home was unreachable (USB forward removed, app restarted). Wi-Fi and airplane mode were not changed.
- Device logs were not cleared; crash entries were read from a recorded start time. Helix crashes in the whole run: 0.

| Revision | Used for | Mobile debug APK SHA-256 |
|---|---|---|
| 66cb9a9f | install, sign-in, found the estimate fault | d57cf31eb76ca69b584a0cb6d92c1a70875cb9a57ec93e6be2e3a07fa86faba8 |
| c90c6a98 | downloads, offline journey, faults, corruption; found the member fault | 16ffe54c1db97ab9f96313b3fc3384066ecd9b9fa7109624f88387d88311de66 |
| 2b230a7f | member isolation recheck, pause/cancel, upgrade conversion, revocation | see APK hash line at the end |
| 8cfc246f | only to create an unencrypted download for the conversion test | local build |

A check passed on c90c6a98 was not repeated on 2b230a7f unless listed there; that commit changes only when the offline list is rebound to a member.

## Results
| Check | Verdict | Notes |
|---|---|---|
| Install, sign-in, upgrade keeps sign-in | PASS | |
| Quality choice with size estimates | FAIL then PASS | estimates never loaded (`?` escaped in the path), fixed `c90c6a98` |
| Original download | PASS | 42 MB and 461 MB titles |
| Storage saver: "Preparing on your Home", download of the prepared copy | PASS | 11.7 MB against 24 MB original |
| High and Balanced tiers | NOT_RUN | offered with estimates only |
| Download continues after leaving the app, private progress notification | PASS | foreground service seen running |
| Resume after a force stop mid-download | PASS | 273 MB to complete |
| Recovery from a lost network mid-transfer | NOT_RUN | removing the USB forward does not cut an open connection; unit-tested only |
| Pause, resume, cancel | PASS | partial file removed on cancel |
| Encrypted at rest, completed and partial files | PASS | `HXE2` header; 0 of 2001 sampled source blocks present (60 for the 461 MB file, 510 in a partial); no container markers |
| No plaintext media written during playback | PASS | listing of app files over 100 kB: only encrypted copies and the work database |
| Saved subtitle and index not readable | PASS | |
| Offline playback of encrypted copies, seeking | PASS | |
| Offline audio switch, subtitles off/on and in time | PASS | audio switch confirmed from player and decoder state, not by ear |
| Paused skips accumulate (fault 2) | PASS | offline and online |
| Leaving the player (fault 1) | PASS | no crash anywhere in the run |
| Downloaded title plays offline (fault 5) | PASS | |
| Audio switch on a converted stream (fault 3) | PASS | DTS title; Home rebuilt with `0:a:1` |
| Subtitles in time after resuming a converted stream (fault 4) | PASS | cue 155s at 2:39 |
| Offline resume after leaving and after app restart, several sessions | PASS | |
| Progress syncs on reconnect; "Resume from" updates on the details screen | PASS | |
| Conflict asks; "Use this device's" writes; Home untouched until chosen | PASS | "Keep the Home's" was run on the earlier tablet only |
| Details screen refreshes after online playback | PASS | |
| Remove a download | PASS | media and subtitle files gone |
| Damaged stored copy: clear message, no crash, Retry downloads it again | PASS | 8 bytes overwritten with `run-as` |
| Second member sees none of the first member's downloads | FAIL then PASS | titles were visible after switching, fixed `2b230a7f`; rechecked both ways. Files were never openable by the other member |
| Member without download permission is refused with an explanation | PASS | |
| Unencrypted copy from an earlier build is encrypted on upgrade and plays, resume kept | PASS | |
| Session revoked while disconnected | PASS | the downloaded copy still plays until reconnect (documented limit); on reconnect the session ends and the list is hidden |
| Lease expiry, storage full, storage limit, Wi-Fi-only and charging-only behaviour, airplane mode, reboot, rotation | NOT_RUN | need setting or clock changes |
| Notification permission prompt (Android 13+) | NOT_RUN | this tablet is Android 11 |
| Release (R8) build, Helix TV handoff, Android TV, phone, other tablets | NOT_RUN | |
| Google Cast | BLOCKED | needs a registered App ID |

## Raw evidence (local, untracked)
`data/wave-vi-evidence/fire-2026-12-01/` (screenshots of Helix only). Hash manifest SHA-256
`01fd8665d6605e7e1a54bfb068ea4b594c99b27fc604dec2dcd4605832e1c38e`.

APK installed for 2b230a7f: `bb16dbed12825ff6050355b957a7e0d50b72e544dc1565aca418989cd5a1846f`.
