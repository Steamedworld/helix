# Wave VI integration

Branch `integration/helix-wave-vi`, created from the cloud candidate `28bc8f46` with the local branch
(`claude/project-thread-8gf792`, `8cfc246f`) merged without conflicts, original commits kept.

**Not complete:** none of the integrated build has run on a physical device yet. Everything below marked
"unit" or "gate" is software qualification only.

## The five faults found on the tablet (Amazon ATROWI, 2026-11-30)

Run identity, hashes and full results: `devices/ATROWI-2026-11-30.md`.

| # | Symptom | Reproduce | Root cause | Fix | Automated cover | Device (before merge) | Device (integrated) | Limits |
|---|---|---|---|---|---|---|---|---|
| 1 | App crashes on leaving the player | play online, press Back | `onCleared` ran `stop()` on `Dispatchers.IO`, touching ExoPlayer off the main thread | `6bc19799` | `PlaybackTest.leavingSavesOffThePlayerThreadWithoutTouchingTheEngine` | PASS | NOT_RUN | TV shares the code; never run on a TV |
| 2 | Skips while paused move once; time label stuck | pause, tap back-10 three times | paused position was the last confirmed one, not the player's | `6bc19799` | `PlaybackTest.skipsWhilePausedMoveTheShownPositionButNotTheConfirmedOne` | PASS | NOT_RUN | leaving after a paused seek saves the confirmed place, not the target |
| 3 | Audio track choice does nothing on a converted stream | AC-3 file with AAC second track, choose French | the converted stream holds one track; the player had nothing to switch to | `877db6d0` | two `PlaybackTest.choosingAudio…` tests | PASS (checked from the server's conversion arguments, not by ear) | NOT_RUN | |
| 4 | Subtitles late by the resume offset | resume a converted title with subtitles | restarted stream starts at 0, cues were not shifted | `9173db54` | two `PlaybackTest.subtitles…` tests | PASS | NOT_RUN | |
| 5 | Downloaded titles never play offline | download, cut the Home, play | player fetched `file://` through OkHttp | `0f3c7f5f`, superseded by the encrypted data source | none at the Media3 layer | PASS (on `0f3c7f5f`) | NOT_RUN | **the code that passed on the device has been replaced; retest first** |

## Offline media encryption (was release-blocking)

**Root cause.** The shipped app never used encryption for media: only the download index was encrypted, as
`docs/wave-v/OFFLINE.md` said, while summaries called it "encrypted offline storage". The cloud lane then wrote
`MediaVault` but left it unwired, and it encrypted only after a complete plaintext file had been written, so every
interrupted download would have left plaintext behind.

**Now.** AES-256-GCM in 64 KiB records, written as bytes arrive. Random data key per copy, wrapped by an Android
Keystore key (`helix_offline_media_v1`) and bound to member and copy. Random nonce per record. Record index and
total length are authenticated. Transfers resume on a record boundary. SHA-256 is checked by decrypting in memory.
Playback reads through a Media3 `DataSource` (`helix-offline://`); saved subtitles are sealed the same way.

**Copies made by earlier builds** are encrypted in place on the next sign-in or app start: verified against the
authorized SHA-256, rewritten, then swapped in. Without room they are kept, marked "free some space" and not played
offline. Unfinished plaintext partials are converted, or discarded and refetched if there is no room. Replacing a
file does **not** forensically erase old bytes from flash.

**Not covered:** queued progress and resume places (title ids and times) are unencrypted. This is protection at
rest, not DRM; the app decrypts to play. A disconnected device cannot learn of revocation.

Cover: `EncryptedMediaTest` (unit, JVM cipher). Keystore behaviour, Media3 playback and seeking of encrypted copies,
on-device inspection, corruption handling and migration on a device: **NOT_RUN**.

## Offline resume and "Resume from"

- The last place and the Home revision are kept on the device and survive a sync. Order at start: the viewer's
  explicit choice, then unsynced activity on this device, then the Home if reachable, then the kept place.
- Details, Home and Downloads refresh on return from playback, fetching only what they show.
- Offline, the details screen cannot load; Downloads shows "Resume from".
- Cover: `OfflineResumeTest`, `EncryptedMediaTest` resume tests. Screen behaviour: **NOT_RUN** on a device.

## Other Android work

Background downloads (WorkManager 2.10.0, new dependency), persistent queue and requeue after network loss, quality
choice with size estimates, preparation status, Wi-Fi only (**now on by default**; earlier builds downloaded on any
network), charging only, storage limit, expiry note, offline audio and subtitle choice with per-member
preferences, TV picker showing availability. All **NOT_RUN** on a device.

Limits: only the signed-in member's queue runs; there is no separate preferred-language setting (the last track
picked is remembered); the release (R8) build has never run on a device.

## Faults found on review before any device run

- A full device was reported as a lost connection and retried for ever; it now stops with a storage reason.
- A cut-short encrypted copy was still listed as ready; it is now marked damaged.
- A device with no track choice now starts from the member's choices on the Home.

## Server faults found during qualification

On ffmpeg 8: no filter was detected so HDR was never tone-mapped, and subtitle burn-in failed. Both fixed.

## Software qualification

Run `release-check:trusted-home`. On this workstation it needs Node 22 (5 web tests fail under Node 24 with a jsdom
`AbortSignal` error) and, without Playwright's own build, `HELIX_CHROMIUM_PATH` (used here: headless shell 1228).
Three gates were added: `offline_encryption_at_rest`, `offline_resume_continuity`, `device_playback_repairs`.
Dependency integrity: clean-clone build with an empty cache PASS; tamper tests PASS (see `DEPENDENCY_VERIFICATION.md`).
Upgrade and restore rehearsal on synthetic Homes: PASS (see `STAGING_UPGRADE_REHEARSAL.md`).
Instrumented Android tests: none exist (NOT_RUN).

## Physical regression to run on the final APK

1. Upgrade over the earlier build that holds a plaintext download: sign-in kept, copy encrypted, still plays.
2. Faults 1 to 4 as above.
3. Download; inspect app-private storage (`run-as`): no plaintext structure in `.part` or `.bin`.
4. Home unreachable: play, seek repeatedly, pause, leave, reopen, restart app, resume several times.
5. Damage a stored copy: clear message, re-download works.
6. Second member cannot open the first member's copy. Remove: files gone.
7. Reconnect: progress synced, conflict asks.
8. Background download across app exit and a lost connection; each quality; offline audio and subtitles.
9. Revocation, receiver handoff where a TV exists.

Timestamp or PID bounded log capture only. Never clear device logs.

## Admission

Internal beta: **not recommended** until the physical regression passes. Production: **no**.
Google Cast BLOCKED (owner registration). DLNA deferred. Android TV, Fire OS, Samsung: NOT_RUN.
