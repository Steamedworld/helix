# Known limitations (Wave VI)

- No physical-device qualification evidence from the cloud lane: phone, tablet, Fire OS, Android TV are NOT_RUN here. Local-lane results are recorded separately and found two defects on an Amazon tablet (player crash on exit, seek while paused), being fixed by that lane.
- Offline: backend and Kotlin core are tested (tiers, artifacts, tracks, leases). Android Downloads UI, WorkManager background execution and Media3 offline playback are not implemented/qualified. Downloads are not DRM and there is no remote wipe; lease expiry depends on the device clock and OS trust.
- Federated (Trusted Home) downloads stay disabled.
- Connect: Helix TV handoff only. Google Cast is BLOCKED on an owner-registered Application ID and has no sender in this build. DLNA is deferred (SSRF and plain-HTTP risks).
- Gradle dependency verification is trust-on-first-use; the tamper negative test is NOT_RUN.
- Release APKs are unsigned (owner signs). Build-from-HEAD output and checksums are in CLOUD_HANDOFF.md.
- Legacy Home-wide federation credential is retired only by an admin after verified replacements.
- Deferred to Wave VII: Helix Intelligence, semantic discovery, AI recommendations.

## Reported by the local lane (physical device, 2026-11-30)
- **D-3 (security, open):** downloaded media bytes are stored unencrypted (identical to the source); only the offline index is encrypted. "Encrypted offline storage" must not be claimed for media files. Protection today is app-private storage plus lease checks; no DRM, no remote wipe.
- D-1 (open): offline replay starts at 0:00 after offline progress syncs; core-offline needs a locally kept last position.
- D-2 (open): detail and home screens are stale after playback (app-mobile).
