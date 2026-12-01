# Known limitations (Wave VI)

- The integrated build has run on one Amazon Fire tablet (debug build, see devices/). Phones, other tablets, Android TV and the release build are NOT_RUN.
- Offline: encryption at rest, background downloads, quality choice and offline tracks are implemented; most are device-checked on one Fire tablet (lease expiry, storage limits and network loss are not). Downloads are not DRM and there is no remote wipe; lease expiry depends on the device clock and OS trust. Queued progress and resume places are not encrypted.
- Federated (Trusted Home) downloads stay disabled.
- Connect: Helix TV handoff only. Google Cast is BLOCKED on an owner-registered Application ID and has no sender in this build. DLNA is deferred (SSRF and plain-HTTP risks).
- Gradle dependency verification is trust-on-first-use; tamper tests reject altered hashes, artifacts and wrapper checksums.
- Release APKs are unsigned (owner signs). Build-from-HEAD output and checksums are in CLOUD_HANDOFF.md.
- Legacy Home-wide federation credential is retired only by an admin after verified replacements.
- Deferred to Wave VII: Helix Intelligence, semantic discovery, AI recommendations.

