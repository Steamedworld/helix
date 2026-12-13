# Outstanding production decisions (Wave X)

Production remains **NO_GO**. Items needing the owner, with a recommendation.

| ID | Decision | Recommendation |
|---|---|---|
| D-1 | One release version across server, web and Android; tag scheme | Adopt `1.0.0-rc.N` for all surfaces; tag the exact qualified commit |
| D-2 | Ship example service unit + reverse-proxy configuration | Yes, generated and tested by the deployment rehearsal; no container image yet |
| D-3 | Debug-signed installs cannot upgrade to a release-signed app | Accept reinstall + re-pair for the first signed release; state it in release notes |
| D-4 | Signing key custody, backup, rotation plan | Owner-held offline key with two encrypted copies; document lineage rotation before first release |
| D-5 | **First-run setup is unauthenticated**: whoever reaches a fresh Home first can claim the administrator. A Home must not be reachable by untrusted parties before setup | Add a required one-time setup token in production (separate, small change, not made in this wave); until then, complete setup on loopback/LAN before exposure |
| D-6 | Update notification channel for apps | None for the first release (manual sideload) |
| D-7 | Isolated environment for the multi-Home rehearsal (hosts, network, window) | Two owner-controlled machines on a private segment; approval needed before any run |
| D-8 | Fire KFRASWI install of the `.xqual` build; Lenovo/Samsung availability | Authorize KFRASWI only, after the matrix is reviewed |
| D-9 | External-drive test: drive, folder, window | Owner confirms (see STORAGE_RECOVERY_PLAN.md) |
| D-10 | TV: hardware, receiver, window; Cast product decision; DLNA | TV stays NOT_ADMITTED; Cast BLOCKED; DLNA deferred |
| D-11 | Pre-upgrade backups are unencrypted and unpruned | Accept for now; document that operators copy them into the encrypted backup and remove old ones manually (Helix never deletes) |
| D-12 | Remote preservation of branch `integration/helix-release-preparation` | Authorize a non-force push at the checkpoint |
| D-13 | Real-Home upgrade rehearsal on a *copy* (STAGING_UPGRADE_REHEARSAL.md) | Not requested; stays NOT_RUN |
