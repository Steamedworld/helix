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

## Added (Phase 2: Media Constellations)

All member routes work inside the caller's libraries only, and answer 404 while Helix Intelligence is disabled.

* `GET /api/v1/discover/constellation` takes `focus` (`title:<id>`, `theme:<id>` or `creator:<name>`) and optional `relations` (comma list). Returns a bounded graph: `focus`, `nodes`, `edges`, `items` (media cards for title nodes), `coverage`, `notices`, `unavailable`, `truncated`. Every edge has a `relation`, a `provenance` (`verified` catalogue fact, `inferred`, `similarity`, `admin`), a `strength` and `band`, a plain-language `explanation` and verbatim `evidence`. A title the caller cannot see answers 404, exactly like a missing one. Limits: 40 nodes, 60 edges, 8 per relation.
* `GET /api/v1/discover/themes` themes with how many titles the caller can see; themes with none are omitted.
* `GET /api/v1/discover/capabilities` also returns `constellations` (boolean).

## Added (Phase 2, administrator)

* `GET /api/v1/admin/intelligence/themes/review` takes `theme` and `limit`. Weakest inferred assertions first, with evidence and any existing decision.
* `POST /api/v1/admin/intelligence/themes/review` body `{mediaItemId, themeId, decision: rejected|accepted|clear}`. Decisions are durable and survive every rebuild.
* `POST /api/v1/admin/intelligence/relationships/review` body `{a, b, relation, decision}` for a pair of titles.

## Added (Phase 3: Personal Curator)

All routes answer 404 while Helix Intelligence is off. Everything is computed from the signed-in member's own signals, inside their libraries.

* `GET /api/v1/discover/curator` suggestions: `consent`, `basis` (`history` only after the member opts in, otherwise `catalog`), `picks`, `overlooked`, `notices`, `items` (media cards). Each pick has a `reason` (`theme`, `creator`, `genre`, `overlooked`), `truth` (`fact` or `inferred`), and verbatim `evidence` for themes.
* `PUT /api/v1/discover/curator/consent` body `{enabled: boolean}`. Turning it off deletes the stored profile immediately.
* `GET /api/v1/discover/curator/profile` the member's own taste summary as weights (themes, genres, creators). Never titles or dates.
* `DELETE /api/v1/discover/curator/profile` reset: forget what was learned; with consent on it is rebuilt from current history on next use.
* `POST /api/v1/discover/curator/programme` body `{themeId?, minutes?, count?}` a short themed viewing programme within a time budget. Saving it uses the existing collection endpoints.
* The viewer preference `curatorUsesHistory` (default false) is the consent switch and is also settable through `PUT /api/v1/me/preferences`.
* Collections accept `kind: "intelligent"` with closed-vocabulary rules (`themes`, `match`, `excludeThemes`, `genres`, `yearFrom`, `yearTo`, `unwatched`, `minStrength`, `sort`, `limit`). They are evaluated per viewer inside their libraries, keep private and household visibility, and evaluate to nothing while Helix Intelligence is off.
* `GET /api/v1/admin/intelligence/status` also reports `curator.profiles`, a count with no member or taste detail.

## Added (Phase 4: Ask Helix)

Answers 404 while Helix Intelligence is off. Read-only, member-scoped, ephemeral.

* `POST /api/v1/discover/ask` body `{query, conversationId?, limit?}`. The question becomes a structured plan, never a query or command. Returns `conversationId`, `turn`, `mode` (`basic`, or `assisted` when an optional local model refined the plan), `summary`, `understood` (chips), `unsupported` (things the metadata cannot answer, said plainly), `matches` (each with `why` lines labelled `fact` or `inferred`, with verbatim `evidence` for themes), `total`, `relaxations` (what to drop for more results, with counts inside the caller's libraries), `notices`, and `items` (media cards). Permissions are re-evaluated on every turn. Limits: 300-character questions, 20 turns, 20 minutes, 30 questions per minute per member; 429 and 503 when over.
* `DELETE /api/v1/discover/ask/:id` ends a conversation. A conversation belonging to someone else answers as unknown.
* `GET /api/v1/discover/capabilities` also returns `ask` (boolean).

Conversations live in server memory only and hold nothing but the last structured plan.

## Added (Phase 5, administrator)

* `GET /api/v1/admin/intelligence/hardware-profiles` governor profiles (`low` measured on the owner's 4-core CPU, `balanced` and `high` estimates) and the recommended one.
* `PUT /api/v1/admin/intelligence/settings` also accepts `governor` (`profile`, `indexingWindow` as local-minute start/end plus UTC offset, `pauseWhenBusy`), `candidate` and `previous`.
* `PUT /api/v1/admin/intelligence/candidate` body `{embedding}` builds a second index beside the active one; it serves nothing until activated.
* `POST /api/v1/admin/intelligence/candidate/activate` swaps it in; 409 until the candidate covers every current document.
* `POST /api/v1/admin/intelligence/rollback` returns to the previous model while its embeddings are stored and complete.
* `POST /api/v1/admin/intelligence/models/prune` deletes stored embeddings of models that are neither active, candidate nor previous.
* `GET /api/v1/admin/intelligence/status` also reports `indexing.held` (`ok`, `playback`, `load`, `outside_window`), `governor`, `candidate` coverage and `previous`.

There is still no endpoint that downloads or installs a model.
