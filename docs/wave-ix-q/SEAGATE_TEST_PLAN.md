# Seagate external-drive test plan (for owner approval; NOTHING here has been run)

Status: PROPOSAL. No real drive was touched in Wave IX-Q. Evidence so far comes from small synthetic volumes (tmpfs) inside a
cloud container. Those prove the software's behaviour on a separate device; they say nothing about USB, power, sleep, file-system
quirks (exFAT/NTFS/ext4), drive spin-down or a real unplug.

## Why a real-drive test is still needed
Software-simulated unplug, volume substitution and full disks passed. What only a real drive can show: the identity we record
survives a re-plug on this workstation's mount scheme; the drive's file system honours atomic rename and fsync as the backup
relies on; space reporting matches what is actually writable; a slow drive does not trip the time bounds.

## Rules (hard)
1. Existing contents of the Seagate are never read, listed beyond the single approved folder, modified, moved, renamed or deleted.
   Existing archives (including the Wave VII and Wave VIII age archives) stay exactly as they are.
2. The test writes ONLY inside one new empty folder named `helix-qualification-<date>` that the owner creates and approves.
   The destination registered in Helix is that folder, kind `external_drive`.
3. Synthetic Home only (throw-away data directory, generated catalogue, no real library, no private Home database).
4. Passphrase is a throw-away test value typed by the owner; never the owner's real recovery key. Nothing is uploaded.
5. Before and after: the owner (or a read-only listing the owner runs) records the drive's top-level listing and free space.
   A byte-for-byte unchanged listing outside the test folder is part of the pass criteria.
6. No backup pruning, no deletion by Helix (the software has none). The test folder is removed by the owner afterwards, if wanted.

## Steps (about 30 minutes, owner present)
| # | Step | Expected result |
|---|------|-----------------|
| 1 | Owner creates the empty test folder, notes free space and the top-level listing | baseline recorded |
| 2 | Register the folder as an external-drive destination | accepted; identity recorded |
| 3 | Create a backup (synthetic Home, throw-away passphrase) | succeeded, verified by read-back, no staging folder left |
| 4 | Rehearse restore into a new empty scratch folder on the workstation disk | integrity ok, app starts, sign-in works |
| 5 | Restore to a new directory | files match manifest checksums |
| 6 | Unplug the drive; preview a new backup | refused, nothing written anywhere |
| 7 | Re-plug the same drive | recognised as the same destination |
| 8 | (optional, only with a second spare drive the owner chooses) plug a different drive at the same mount point | refused as identity mismatch |
| 9 | Re-check listing and free space | nothing outside the test folder changed |

## Pass / stop
Stop immediately and report if any step touches anything outside the test folder, if the drive disconnects mid-write (record the
result; Helix must show the backup as failed, never completed), or if anything is unexpected. A failure is evidence, not an error to retry.

## What the owner must approve
(a) the drive and the one folder, (b) the time window, (c) that Claude may drive Helix against it via Remote Control or that the owner
runs the listed steps. No Claude action touches the drive until that approval is given.
