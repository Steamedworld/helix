# IX-C Protection and backups (commit ff086fd1)

* Destinations are explicitly approved local folders or attached external drives, identity-bound (a different volume at the same path is refused). No cloud upload. A missing or swapped volume is reported unavailable and never written to.
* Format `helix-backup/1`: passphrase-derived key (scrypt, HKDF), AES-256-GCM chunks, manifest MAC. The passphrase is supplied at execution only and never stored.
* Authoritative data (database, settings) is separated from derived data (search index, caches, intelligence index), which is rebuilt rather than preserved. Class-specific retention is applied per data class (prerequisite).
* Verification is honest: "checksums OK" is not "restore tested". Rehearsal restores into a new, empty folder and never touches the live data. Restore targets a new folder only.
* No deletion or pruning of backups. Scheduled backup is not activated.
* Tests: `adminBackup.test.ts` (container, destinations, creation, check/rehearse/restore, crash recovery, findings). Gate: `admin_storage_backup_safety`.
* Not shown: any claim that a real backup was written to a real drive. All runs were on synthetic data in a temporary directory.
