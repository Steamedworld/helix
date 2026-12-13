# Wave XI native API additions (Cultural Bridge)

All routes are administrator-only. Anonymous requests answer 401 and ordinary members answer 403. Phone and tablet apps do not call these routes in Wave XI-A; the web console uses them. Responses use the usual `{ ok, data }` envelope. Unknown fields must be ignored by clients. Every change to cultural state goes through the Wave IX maintenance authorization routes (`cultural.set_enabled`, `cultural.pin_trust_root`, `cultural.import_package`, `cultural.acknowledge_reinstatement`, `cultural.approve_key_rotation`, `cultural.rollback`). No route accepts an upload or a URL: packages are read only from the local inbox folder on the Home.

## Cultural Bridge (XI-A)

* `GET /api/v1/admin/cultural/status` enabled state, profile, pinned trust root (key ids and fingerprints only), active and highest-seen generation, retained generations with an integrity flag, verification state, last successful import, expiration, revocation and reinstatement counts with reinstatements awaiting acknowledgement, availability (`DISABLED`, `UNINITIALISED`, `AVAILABLE`, `EXPIRED`, `RECONCILIATION_REQUIRED`) with its reason, any pending key rotation proposal, and recent import failures. It never contains a filesystem path or key material other than public fingerprints.
* `GET /api/v1/admin/cultural/inbox` the names (not paths) and kinds of entries in the local inbox folder, at most 100.
