# Wave VIII native API additions (Helix Intelligence)

All additions are backward compatible. Existing clients are unaffected: a request without the new parameters behaves exactly as before, and responses gain only optional fields that older clients ignore.

## Extended

* `GET /api/v1/search` gains optional `mode` (`lexical` default, `strong`, `hybrid`, `semantic`) and `explain=1`. Items may carry an optional `why` object (`by`: `text`/`meaning`, matched `terms` and `fields`, optional `similarity`). The response may carry `degraded` (`semantic_unavailable`, `semantic_busy`, `semantic_failed`) when a model-backed mode fell back to strong lexical search. Unknown fields must be ignored.

## Added (session)

* `GET /api/v1/discover/similar/:id` titles like this one, restricted to the caller's libraries. A title the caller cannot see answers 404, exactly like a missing one.

* `GET /api/v1/discover/capabilities` which search mode the caller should use now: `lexical` (intelligence off, the default), `strong`, or `hybrid`; plus whether semantic matching is currently available. Contains no provider or administrator detail.

## Added (administrator)

* `GET /api/v1/admin/intelligence/status` aggregate counts, provider health, queue state. Never contains queries, titles, histories or taste data.
* `GET /api/v1/admin/intelligence/settings`, `PUT /api/v1/admin/intelligence/settings` configuration; loopback endpoints, or one LAN endpoint explicitly approved by an administrator. Disabled by default.
* `POST /api/v1/admin/intelligence/reindex` re-check documents and resume embedding (idempotent).
* `POST /api/v1/admin/intelligence/provider/test` embeds a fixed neutral phrase to check the provider.

There is deliberately no endpoint that downloads or installs a model.
