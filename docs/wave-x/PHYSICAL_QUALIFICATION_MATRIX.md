# Phone and tablet physical qualification matrix (Wave X-C) — nothing here has been run

Every row starts **NOT_RUN**. A row becomes PASS only when a person ran it on the named device, with the named build checksum, and recorded evidence. Robolectric/JVM results from earlier waves are *not* physical evidence and are listed only as "software proof".

## Rules
- Primary device: the existing Fire tablet KFRASWI. **No install, sideload, uninstall, data clear or log capture without the owner's device-specific authorization for that device and that build.**
- Isolation: use the qualification APK (`app.helix.mobile.xqual`, `-PhelixQualSuffix=.xqual`). It has a different application id, so it installs beside the qualified Helix install and the owner's other apps; **do not use `adb install -r` of any `app.helix.mobile*` APK over an existing package, and do not uninstall anything**. Orbified, other apps' data and system logs are not touched.
- Synthetic Home only: a throw-away Home started from the server artifact, synthetic accounts (one administrator, two members), generated media, loopback/LAN only, throw-away secrets. No real library, no real accounts.
- Lenovo and Samsung devices: not scheduled. They need confirmed availability and separate authorization; the same matrix applies.

## Preparation (software, done in this wave)
1. Build: `cd clients/android && ./gradlew -PwithAndroid -PhelixQualSuffix=.xqual :app-mobile:assembleDebug` (Android SDK required; not available on the workstation by owner rule, so build elsewhere).
2. Record SHA-256 of the APK and the `release-manifest.json` revision; verify `aapt2 dump badging` shows `app.helix.mobile.xqual` (gate `release_android_purity_identity` does this).
3. Start the synthetic Home from `helix-server-<rev8>.tar.gz` on the owner-approved host with `NODE_ENV=production`; complete first-run setup before exposing it on the LAN; create the three accounts and two libraries (one shared to the members, one administrator-only) with generated media.

## Matrix
| # | Area | Procedure | Pass criterion | Software proof so far | Status |
|---|---|---|---|---|---|
| C1 | Authentication | Sign in as administrator and as a member; wrong password; expired session | Correct accept/reject; no token or password on screen or in logcat excerpts shown to the tester | native auth tests | NOT_RUN |
| C2 | Administrator summary | You → Home health | Read-only summary matches the web console wording; "open Helix Control on the web" note | Robolectric shots, parity tests | NOT_RUN |
| C3 | Ordinary-member denial | Member account | No Home-health row; no route to findings | adminNativeParity | NOT_RUN |
| C4 | Household switching | Switch member A→B→A | Watch state, libraries and downloads follow the member; no leakage | — | NOT_RUN (Wave VII outstanding) |
| C5 | Sign-out | Sign out member, then administrator | Session revoked server-side; admin view gone; downloads remain encrypted | credential tests | NOT_RUN (Wave VII outstanding) |
| C6 | Picture-in-picture | Play, press Home, return | Playback continues in PiP; controls work; position kept | — | NOT_RUN (Wave VII outstanding) |
| C7 | Landscape | Rotate during browse and playback | Layout usable; summary readable | Robolectric landscape shot | NOT_RUN (Wave VII outstanding) |
| C8 | Playback | Direct play, remux, transcode of generated media; subtitles; audio tracks | Plays; seek works; correct tracks | media tests | NOT_RUN |
| C9 | Downloads | Download an item (member with download permission), and one without | Permission enforced; file encrypted at rest; size/hash match | downloads tests, encryption tests | NOT_RUN |
| C10 | Offline resume | Airplane mode, play downloaded item, stop mid-way | Resumes at the same position offline | offline resume tests | NOT_RUN |
| C11 | Progress sync | Reconnect after C10; play on web | Newest position wins on both; no regression | progress continuity | NOT_RUN |
| C12 | Device revocation | Administrator revokes the device | App loses access within the refresh window; downloads stop authorizing; no crash | native auth tests | NOT_RUN |
| C13 | Home unreachable | Stop the Home / airplane mode | "Couldn't reach" state, never "all clear"; retry works | admin adapter tests | NOT_RUN |
| C14 | Upgrade in place | Install a later `.xqual` build over the earlier `.xqual` (never over any other id) | Sign-in and downloads persist | — | NOT_RUN |
| C15 | Cold start / resources | Cold start time, memory during playback | Recorded, no crash | — | NOT_RUN |
| C16 | Release build on device | Install the owner-signed (or, before signing exists, the release-unsigned build via the owner's chosen route) `.xqual`-suffixed equivalent; repeat C1, C8, C9 | Same results as the debug build; no demonstration content visible; release purity gate already passed in software | purity gate | NOT_RUN (needs signing decision, D-4) |
| C17 | Offline limits | With downloads present: let a lease expire (administrator shortens it on the synthetic Home), fill storage to the app's limit, drop the network mid-download | Expired lease stops authorizing offline play; storage limit reported without data loss; interrupted download resumes or fails cleanly | download/lease tests | NOT_RUN (Wave VI outstanding) |

Per-device run sheets: Fire KFRASWI (first), Lenovo, Samsung. The same 17 rows apply to each device; a device is admitted only for its own passing rows. Lenovo and Samsung are not scheduled until the owner confirms the devices exist and authorizes them individually.

## Evidence
For each row: device model/serial label, OS version, APK SHA-256, tester, date, PASS/FAIL, a screenshot or screen recording stored outside the repository (gitignored `data/`), failures kept. Findings go to a defect list, not into silent retries.

## Authorization needed from the owner
(a) install of the `.xqual` APK on KFRASWI (device-specific), (b) host and window for the synthetic Home, (c) whether screenshots may be shared with the cloud thread (default: summaries only).
