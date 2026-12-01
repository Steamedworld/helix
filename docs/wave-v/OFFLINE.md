# Helix Offline (Wave V Phase 3)

## Authorization model
A **download lease** authorizes one *device session* to hold one *copy of one file* for a bounded time.

| Rule | Behaviour |
|---|---|
| Who | Native device sessions only. A web session gets `403 native_device_required`. |
| Permission | New per-library `can_download` (migration 0030, default **off** for every grant; admins as Home owner excepted). `can_play` never implies it. Omitting `can_download` when editing a permission keeps its value. |
| Trusted Homes | **Disabled.** Federated media returns `federated_download_disabled`. No peer download grant exists; adding one needs a source-side per-library grant first. |
| Visibility | An item the user cannot see answers 404 like a missing item. |
| Term | 14 days (`HELIX_DOWNLOAD_LEASE_DAYS`), renewable while permission and device session hold, absolute ceiling 90 days, then re-authorize. |
| Credential | No long-lived or federation credential on the device. The file route is authenticated by the device's own access token; leases are bound to that device session and user. |
| Bounds | 200 live leases per device; 3 concurrent transfers per device and 8 per Home; 60 authorizations / 10 min / device. |
| Integrity | Size and SHA-256 are fixed at authorization; the client verifies both before a copy becomes playable. A file replaced on the Home after authorization is refused until re-authorized. |
| Quality | `original` only. `optimized`/`reduced` are advertised as unavailable: the existing conversion path streams fragmented live output and is deliberately not reused for durable copies (no new unbounded encoding workload). |

### Revocation — what is and is not possible
- Device revoked, user disabled, `can_download` or `can_play` withdrawn, lease released: **new transfers and renewals are refused immediately**.
- A *disconnected* device cannot be told. It keeps the bytes it already holds. The app refuses to play a copy after its lease expires (default ≤ 14 days offline) and deletes copies the Home refuses to renew when it next reconnects.
- Already-copied media **cannot be remotely deleted** and there is no DRM: someone with full control of the device OS can copy the file. The protections are honest boundaries, not guarantees.

> **Wave VI update.** Media, saved subtitles and the index are now encrypted at rest and downloads run in a background job. This page describes Wave V, where only the index was encrypted. See `docs/wave-vi/INTEGRATION.md`.

## Native download manager (`clients/android/core-offline`)
Pure Kotlin/JVM so it is unit- and real-Home-tested without a device. Queue, pause/resume (HTTP Range), cancel, retry (bounded), interruption recovery, process-restart recovery (`recover()`), storage checks *before* the first byte (device free space + reserve, per-member cap), partial-file cleanup, SHA-256 + size verification, lease renewal on reconnect (`syncLeases`), expiry gating (`playable`).
Storage: app-private `filesDir/offline/<member>/` only (never shared storage); the manager only ever deletes `*.part/*.bin` under its root and never unrelated files; index metadata is AES-GCM encrypted with the Android Keystore cipher; per-member isolation; sign-out **deletes** that member's copies by default (`SignOutPolicy.KEEP_DOWNLOADS` is explicit); uninstalling removes the private directory.
Android layer (`OfflineHub`, Downloads screen, Download button on details, offline branch of `PlayerViewModel`): a downloaded, verified, in-date copy plays from the local file through Media3 with no Home contact.

## Offline progress reconciliation
Offline plays are queued per member with the Home's progress revision known at download time (`baseRevision`). On reconnect `OfflineSync`:
1. Home still at that revision → ordered write (`base_revision`).
2. Home never saw the title → first write.
3. Home moved and positions agree within 5 s → entry dropped, nothing lost.
4. Otherwise (including any deliberate restart/unwatch) → **the viewer chooses** ("Keep the Home's" / "Use this device's"; the latter is an explicit forced write). The largest position never wins automatically.
A queued entry can only be sent through its own member's session; another member's progress is never shared.

## Qualification status
| Claim | Level |
|---|---|
| Lease protocol, permissions, revocation, expiry, ranges, isolation | Backend tests (`downloads.test.ts`, 12) |
| Manager state machine, verification, recovery, storage, sign-out, isolation, encrypted index, ranged transport | Kotlin JVM tests (28) |
| Authorize → download → verify → "offline" play → local progress → reconnect → reconcile → conflict → remove; play-only user refused; revoked device refused | Real isolated Home over real HTTP (3 tests) |
| Physical airplane-mode playback, seeking/pause/resume, close & reopen, Media3 on local file, Keystore index encryption, low-disk behaviour | **NOT_RUN** (no device) — kit in `docs/wave-v/physical-qualification/` |

## Known limitations
No background service/WorkManager yet (downloads progress while the process lives; queue resumes on next launch). No offline audio/subtitle *picker* (embedded tracks play with Media3 defaults); sidecar subtitle files are not downloaded. Offline resume uses the last local place or, when reachable, the Home's. `optimized`/`reduced` qualities unavailable.
