# IX-B Libraries, storage and the authorization contract (commits 9d83f24b, 470311ca)

Libraries and storage probes (catalogue consistency, missing files, volume identity, free space, cache and database size) and the administrative action registry.

* Authorization contract: preview (hashed, 15 minute life) then approve (single-use token bound to administrator, action, preview hash, target and fingerprint; 5 minute life; typed phrase for destructive actions) then execute (target re-previewed before running, lock groups, intent recorded before the work, verification afterwards). An action is `succeeded` only if its verification passed; otherwise `uncertain` or `failed`. A replay returns the existing run. Recovery after a crash records the interruption and never re-runs the action.
* The action registry is closed and validated: unknown action types are refused (prerequisite). Real actions: `library.scan`, `db.wal_checkpoint`, `enrichment.retry_failed`, `search.rebuild`, `cache.clear_idle` (destructive, typed phrase), `audit.prune`, `probe.rerun`, the `backup.*` actions (IX-C) and `schedule.configure` (IX-F).
* Named governor job classes with their own limits; centralised outbound-request policy (nothing in Wave IX makes an external request).
* Tests: `adminLibrary.test.ts`, `adminStorage.test.ts`, `adminActions.test.ts`. Gates: `admin_action_authorization`, `admin_storage_backup_safety`.
