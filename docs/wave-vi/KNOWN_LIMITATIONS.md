# Known limitations (Wave VI)

- No physical-device qualification evidence from the cloud lane: phone, tablet, Fire OS, Android TV are NOT_RUN here. Local-lane results are recorded separately and found two defects on an Amazon tablet (player crash on exit, seek while paused), being fixed by that lane.
- Offline: backend and Kotlin core are tested (tiers, artifacts, tracks, leases). Android Downloads UI, WorkManager background execution and Media3 offline playback are not implemented/qualified. Downloads are not DRM and there is no remote wipe; lease expiry depends on the device clock and OS trust.
- Federated (Trusted Home) downloads stay disabled.
- Connect: Helix TV handoff only. Google Cast is BLOCKED on an owner-registered Application ID and has no sender in this build. DLNA is deferred (SSRF and plain-HTTP risks).
- Gradle dependency verification is trust-on-first-use; the tamper negative test is NOT_RUN.
- Release APKs are unsigned and not built in the cloud lane (no SDK).
- Legacy Home-wide federation credential is retired only by an admin after verified replacements.
- Deferred to Wave VII: Helix Intelligence, semantic discovery, AI recommendations.
