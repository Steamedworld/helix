# Distribution proposal (for owner decision; nothing distributed)

**Server + web.** Self-hosted. Distribute `helix-server-<rev8>.tar.gz` with `SHA256SUMS` and `release-manifest.json` over a channel the owner controls (private release page or direct file transfer). Operators verify the checksum, install production dependencies from the shipped lockfile, create secrets (`docs/PRODUCTION_CONFIG.md`), put a TLS reverse proxy in front, complete first-run setup **before** the Home is reachable beyond loopback/LAN (the first-run setup endpoint is unauthenticated by design; see OUTSTANDING_DECISIONS D-5), and take the automatic pre-upgrade backup into account when upgrading.

**Phone/tablet and TV apps.** Sideload the owner-signed APK (checksums + certificate fingerprint published beside it). No store distribution is proposed for the first release; a store listing needs separate owner action. TV remains NOT_ADMITTED until physical TV qualification passes.

**Staging.** Roll out in rings: (1) owner's Fire KFRASWI on a synthetic Home (qualification APK, `.xqual`), (2) additional owner devices after authorization, (3) a private beta household, each only after the previous ring's matrix passes (PHYSICAL_QUALIFICATION_MATRIX.md).

**Update notices.** No auto-update channel exists; updates are manual. Decision D-6: whether to add an update-check endpoint (not built).

**Rollback.** Server: stop, restore the verified pre-upgrade backup (written automatically under `pre-upgrade-backups/` in the data directory), start the previous artifact. Apps: reinstall the previous signed APK only if the signature is the same; otherwise uninstall/reinstall and re-pair.
