# Known limitations (Wave VI)

- The integrated build has not run on any physical device. An earlier local build ran on an Amazon tablet and found five faults, since fixed (see INTEGRATION.md).
- Offline: encryption at rest, background downloads, quality choice and offline tracks are implemented and unit-tested, NOT_RUN on a device. Downloads are not DRM and there is no remote wipe; lease expiry depends on the device clock and OS trust. Queued progress and resume places are not encrypted.
- Federated (Trusted Home) downloads stay disabled.
- Connect: Helix TV handoff only. Google Cast is BLOCKED on an owner-registered Application ID and has no sender in this build. DLNA is deferred (SSRF and plain-HTTP risks).
- Gradle dependency verification is trust-on-first-use; tamper tests reject altered hashes, artifacts and wrapper checksums.
- Release APKs are unsigned (owner signs). Build-from-HEAD output and checksums are in CLOUD_HANDOFF.md.
- Legacy Home-wide federation credential is retired only by an admin after verified replacements.
- Deferred to Wave VII: Helix Intelligence, semantic discovery, AI recommendations.

