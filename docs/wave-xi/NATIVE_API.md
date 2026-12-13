# Wave XI native API additions (Cultural Bridge)

All routes are administrator-only. Anonymous requests answer 401 and ordinary members answer 403. Phone and tablet apps do not call these routes in Wave XI-A; the web console uses them. Responses use the usual `{ ok, data }` envelope. Unknown fields must be ignored by clients. Every change to cultural state goes through the Wave IX maintenance authorization routes (`cultural.set_enabled`, `cultural.pin_trust_root`, `cultural.import_package`, `cultural.acknowledge_reinstatement`, `cultural.approve_key_rotation`, `cultural.rollback`). No route accepts an upload or a URL: packages are read only from the local inbox folder on the Home.

## Cultural Bridge (XI-A)

* `GET /api/v1/admin/cultural/status` enabled state, profile, pinned trust root (key ids and fingerprints only), active and highest-seen generation, retained generations with an integrity flag, verification state, last successful import, expiration, revocation and reinstatement counts with reinstatements awaiting acknowledgement, availability (`DISABLED`, `UNINITIALISED`, `AVAILABLE`, `EXPIRED`, `RECONCILIATION_REQUIRED`) with its reason, any pending key rotation proposal, and recent import failures. It never contains a filesystem path or key material other than public fingerprints.
* `GET /api/v1/admin/cultural/inbox` the names (not paths) and kinds of entries in the local inbox folder, at most 100.

## Cultural identity (XI-B)

Administrator routes (web console only):

* `GET /api/v1/admin/cultural/mappings` every identity decision: confirmed links with their effect under the current package (`active`, `redirected`, `withheld` for a revoked or withheld work, `item_missing`, `conflict`) and rejected proposals.
* `GET /api/v1/admin/cultural/review` proposals (bounded, `limit` up to 200) for films and shows without a decision. A proposal is `candidate` or `needs_review`, never confirmed; links are made only by the `cultural.confirm_mapping` action (`cultural.reject_mapping`, `cultural.remove_mapping` complete the set).

Member routes (signed-in members; no screens use them in Wave XI). While the Cultural Bridge is off, or culture is withheld, both answer exactly like an unknown id (404).

* `GET /api/v1/cultural/works/:workId` public knowledge about a work from the verified package (`work`, `attribution`, `source` with the package generation and an as-of date) and, separately, `availability.items`: the member's own authorised copies linked to it. A copy in a library the member cannot see contributes nothing, not even a count. A merged work answers with the surviving work and `redirectedFrom`.
* `GET /api/v1/cultural/items/:itemId` the work linked to a catalogue item the member can see (`work` is null when there is none). An item the member cannot see answers like a missing one.

`GET /api/v1/discover/constellation` gains an optional `culturalEdges` array (cultural relationships such as `remake_of` between titles already in the response, `provenance: "cultural"`). It is absent while the Cultural Bridge is off or withheld, and cultural relationships never appear in `edges`. Clients must ignore unknown fields and show unknown `relation` or `provenance` values as unrecognised rather than failing.
