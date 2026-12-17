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

## Member experiences (XI-C to XI-F)

Signed-in members. While the Cultural Bridge is off, or culture is withheld (expired, reconciliation required, refused by profile), every route below answers exactly like an unknown id (404). Text in responses is what the verified package publishes, after the revocation ledger and the rights policy; Helix generates and translates nothing. URLs (`outbound.url`, claim `sources[].url`) are descriptive data for the member's own browser: the Home never requests them. Availability is computed per request inside the member's own Scope and takes three values: `available` (a confirmed link to a copy the member can see; `items` lists those copies), `unknown` (a copy the member can see may be this work but no administrator has confirmed it) and `not_in_libraries` (everything else, including copies in libraries the member cannot see). `source` carries the package generation, `asOf`, `ageDays`, `mayBeOutdated` (older than 30 days) and a note that later revocations are not known until a newer package is imported.

* `GET /api/v1/cultural/status` `available`, `attribution`, `source`, `outbound` (the publisher's page named by the package, or null) and the number of pathways.
* `GET /api/v1/cultural/pathways` every pathway: `id`, `title`, optional `summary` and `difficulty`, and `stops`.
* `GET /api/v1/cultural/pathways/:pathwayId` the pathway resolved for the member: ordered `steps` (`work` with `availability`, `entity`, `section`, `pause`, `note`, each with optional `narration`), `summary` (`stops`, `inYourLibraries`, `withdrawnStops`), `next` (the first stop the member can watch and has not finished, from their own watch state, or null), `programmeItems` (the member's own titles in pathway order, for "Save as a programme" through the ordinary collection routes) and `items` (cards for available stops).
* `GET /api/v1/cultural/items/:itemId/context` (optional `lang=xx`) the Cultural context of one of the member's titles with a live link: `work`, `titles` (the member's language first), `entities` (creators, regions, eras, currents, motifs), `claims` (each with `kind`, `interpretive`, `confidence` and `sources`), `appearsIn` (pathways), `relatedElsewhere` (works in other families, such as the novel a film adapts), `linkedBy` (`administrator`), `canReviewLink` (administrators only), `outbound`. An unlinked, hidden or unknown title answers the same 404.
* `GET /api/v1/cultural/entities/:entityId` an era, region, current, motif or creator, its claims, and its works with the member's availability.
* `GET /api/v1/cultural/preferences` and `PUT /api/v1/cultural/preferences` with `{ "useInSuggestions": boolean }`: the member's own switch for published context in Personal Curator suggestions (default on).

`GET /api/v1/discover/constellation` also gains `culturalNodes`: public works outside the member's libraries connected by a published relationship to a title on the map (`id` is `work:<workId>`, `label`, `year`, `family`, `availability` `not_in_libraries` or `unknown`). They carry no Helix card, poster or id, and appear only in `culturalEdges`, never in `nodes` or `edges`.

`GET /api/v1/discover/curator` gains, while the Bridge is on and the member's switch is on, an optional `published` list on picks (`entityId`, `kind`, `name`, `becauseYouWatched`, `text`) and `publishedBy`. These are extra reasons on picks the Curator already made; they never change which titles are picked or their order. `becauseYouWatched` uses viewing history only when the member has turned on personal suggestions.
