# Wave IX native API additions (Administration)

All routes are administrator-only. Anonymous requests answer 401 and ordinary members answer 403, with no body that names a finding. Phone and tablet apps use the read routes only (read-only summaries); every write stays on the web console in this wave. Responses use the usual `{ ok, data }` envelope. Unknown fields must be ignored by clients.

## Health and findings (IX-A)

* `GET /api/v1/admin/health/summary` counts by status and severity, the newest unresolved findings, and the last check. `status` is `unknown` until a first check has run, `unverified` when a finding could not be re-checked, otherwise `ok`, `attention` or `action`. An acknowledged or snoozed finding still counts as unresolved.
* `GET /api/v1/admin/health/findings` list with `status` (`open`, `acknowledged`, `snoozed`, `resolved`, `unresolved`), `severity`, `area`, `rule`, `limit`, `offset`.
* `GET /api/v1/admin/health/findings/:id` one finding with its lifecycle events.
* `POST /api/v1/admin/health/findings/:id/acknowledge` mark as seen; the problem stays unresolved.
* `POST /api/v1/admin/health/findings/:id/unacknowledge` put an acknowledged or snoozed finding back to open.
* `POST /api/v1/admin/health/findings/:id/snooze` hide until a time within 90 days (`until`); it reopens by itself.
* `POST /api/v1/admin/health/findings/:id/resolve` record a manual resolution; if the problem is still observed it reopens with its history.
* `POST /api/v1/admin/health/probes/run` start a bounded background check; answers 202 at once.
* `GET /api/v1/admin/health/rules` the fixed rule registry with each rule's version and last evaluation.
* `GET /api/v1/admin/health/jobs` recent health-check and job runs.
* `GET /api/v1/admin/health/settings`, `PUT /api/v1/admin/health/settings` thresholds, retention, check schedule. Validated.

## Maintenance authorization (IX-B onward; web console only, never called by phone or tablet apps)

An action is previewed, approved and executed in three separate administrator calls. The approval is bound to the administrator, their session, the action, the preview hash, the target and its fingerprint; it expires and works once. Execution is asynchronous: the answer says the action has started, and `GET /api/v1/admin/actions/:id` gives the verified outcome (`succeeded`, `failed` or `uncertain`).

* `GET /api/v1/admin/actions/registry` the closed list of actions with their class (`read_only`, `maintenance`, `destructive`).
* `GET /api/v1/admin/actions` the administrative action ledger (previews, executions, outcomes).
* `GET /api/v1/admin/actions/:id` one ledger entry.
* `POST /api/v1/admin/actions/:id/preview` what exactly would be touched, the expected changes, side effects, resource cost, recovery options and whether it is irreversible.
* `POST /api/v1/admin/actions/previews/:previewId/approve` create a single-use approval; destructive actions require the typed confirmation phrase.
* `POST /api/v1/admin/actions/previews/:previewId/execute` run the approved preview. A stale approval (the target changed) is refused; a repeat with the same approval reports the same action and never runs twice.
* `POST /api/v1/admin/actions/:id/run` start a read-only action (no approval needed).
* `POST /api/v1/admin/actions/:id/cancel` ask a running action to stop at its next safe point.

## Extension prerequisites (no new routes)

`GET /api/v1/admin/actions/registry` now also reports, per action type, its named `jobClass` and the data classes it `touches`. Probe, rule and action registration is closed after start-up; data is classified authoritative, derived or external; each class of administration data has its own retention policy. None of this adds a route: the API inventory test still lists every route.

## IX-C: library integrity (no new routes)

New findings appear in the existing findings API under the `libraries.*` rules (`files_missing`, `files_unreadable`, `files_changed`, `files_flagged`, `stale_missing_flags`, `catalogue_inconsistent`, `duplicates_suggested`, `metadata_gaps`, `long_unmatched`, `hold_for_removal`). New action types: `library.scan`, `enrichment.retry_failed`, `search.rebuild`. A refused preview returns HTTP 409 with `details.reason` set to the action's own fixed reason code (for example `storage_suspect_unmounted`, `nothing_to_do`). `libraries.hold_for_removal` is a report only: it carries no action, and no action type can remove catalogue entries or media.

## IX-D: backup and recovery (no new routes)

Backups use the existing preview → approve → execute routes. New action types: `backup.register_destination`, `backup.unregister_destination`, `backup.create` (needs `secret`: the backup passphrase, at least 12 characters, sent only in the execute request body, never stored or logged), `backup.verify`, `backup.rehearse_restore` (needs `secret`), `backup.restore_to_directory` (needs `secret`; writes only into a new folder, never over a Home). A weak passphrase is rejected with `secret_invalid` (HTTP 400) before the approval is consumed. There is no action that deletes, prunes or uploads a backup, and no backup action can be scheduled except `backup.verify`. Findings appear under the `protection.*` rules.

## IX-E: Trusted Home and playback diagnostics (no new routes)

Findings appear under the `homes.*` rules (`peer_unreachable`, `peer_credentials`, `sync_failing`, `sync_stale`, `progress_backlog`, `revocation_undelivered`, `grants_changed`, `tombstone_reconciliation`, `clock_inconsistent`) and the `playback.*` rules (`peer_issue`, `session_errors`, `conversion_limit`, `files_unchecked`, `conversion_expected`, `session_replay`). They are derived only from records Helix already keeps; each finding states what the record says and what it cannot say (`uncertainty`). No finding carries a credential, token or peer address, and none proposes an automatic change. The health summary gains no new fields.

## IX-F: maintenance automation and the weekly digest (web console only; native apps do not call these)

Schedules do not exist until an administrator creates one. Creating, changing or removing a schedule uses the ordinary preview, approve and execute routes with the action type `schedule.configure`, so the administrator approves the exact action, target, interval, maintenance window and resource budget. Only actions registered as schedulable can be scheduled; no destructive action ever is. Disabling a schedule needs no approval and also asks a running scheduled action to stop.

* `GET /api/v1/admin/schedules` the configured schedules with state, next runs, last verified outcome in plain words, and the limits.
* `GET /api/v1/admin/schedules/:id` one schedule with its last five runs.
* `POST /api/v1/admin/schedules/:id/disable` switch a schedule off at once (safe cancellation).
* `GET /api/v1/admin/digests` the in-product weekly digests and how many are unread.
* `GET /api/v1/admin/digests/:id` one digest, compiled by fixed code from Helix's own records.
* `POST /api/v1/admin/digests/:id/read` mark a digest read.
* `GET /api/v1/admin/backups` backup destinations (with a live identity check of each) and backup records, for the Protection section. Read-only.
* `GET /api/v1/admin/governor` the optional pressure guard: whether it is on, whether it is holding background work, the last readings, and each decision with a plain reason. The guard is off by default and is switched on with the existing `PUT /api/v1/admin/health/settings` (`governorVeto.enabled`). It can only delay background work; it never starts work and never overrides playback, conversion, memory, window or load protections.

New health rules: `maintenance.schedule_suspended`, `maintenance.schedule_overdue`.


## Native consumption (phone and tablet, read only)

Phone and tablet (Kotlin `core-data` `HelixApi.adminHealthSummary()` and `adminFindings()`, shown by `HomeHealthScreen` in `cinema-ui`) call exactly two routes, both `GET`, both administrator-only:

* `GET /api/v1/admin/health/summary`
* `GET /api/v1/admin/health/findings`

The apps never write: acknowledging, snoozing, running a check, every maintenance action, backups, schedules and the pressure guard are web-only. A member who is not an administrator receives 403 and the entry is not offered. The pinned wire output is `docs/wave-ix/fixtures/health-v1.json` (backend test `adminNativeParity.test.ts`, Kotlin test `HomeHealthParityTest`, which also compares the headline wording with the web console's source). TV is deferred.
