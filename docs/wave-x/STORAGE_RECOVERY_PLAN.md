# Storage and recovery qualification (Wave X-E)

**Status: BLOCKED on owner confirmation. No external drive was touched.** The procedure is the approved plan in `docs/wave-ix-q/SEAGATE_TEST_PLAN.md`, unchanged; this wave adds the pre-conditions and the recovery chain for an upgrade.

## Needed from the owner before any run
1. Which drive (label and mount point as seen on the host), and the host that runs the test.
2. The one new empty folder the owner creates, e.g. `helix-qualification-<date>`, which becomes the only destination.
3. A test window and presence during it, and a throw-away passphrase typed by the owner.
4. Confirmation that the pre/post top-level listing and free-space capture (owner-run, read-only) is acceptable.

## Rules carried over
Existing archives (Wave VII, VIII, IX-Q age archives and their copies) are preserved exactly as they are and never read, listed beyond the approved folder, moved or deleted. Helix has no backup-pruning or original-media deletion and none is added. Physical disconnection only after the software's safe-unmount/eject (or the OS's) completes; an unexpected disconnect during a write is recorded as evidence and must read as *failed*, never completed. Nothing is written to any unapproved destination.

## Recovery chain for upgrades (software, qualified in X-B)
1. On start, if migrations are pending and the database has data, a verified copy is written to `<data dir>/pre-upgrade-backups/` (owner-only permissions, integrity-checked, never overwritten or pruned); if that fails the upgrade does not run.
2. A failing migration is atomic: the database is unchanged.
3. Rollback = stop, start the previous artifact against the verified backup copy. Media files are never touched by migrations (checked by hash).
4. Operators should copy these backups off the Home with the regular encrypted backup; the pre-upgrade copy is not encrypted and lives beside the live database, so it has the same exposure.

## Evidence still to produce (after owner confirmation)
Backup creation, read-back integrity, destination identity, reconnection after eject, isolated restore, unchanged drive listing outside the folder: steps 1–9 of the Seagate plan.
