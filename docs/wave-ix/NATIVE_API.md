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
