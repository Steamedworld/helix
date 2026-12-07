# Wave VIII-Q security review (workstream H) — IN PROGRESS

Method: targeted source and call-site reading plus executable negative tests. **GitNexus is not available in this environment**, so the `impact` / `detect_changes` steps in CLAUDE.md could not be run; they were replaced by text search for every caller of each changed symbol (`normalise` is called only from `httpEmbedding.ts` and `testHash.ts`; `scopedNearest` only from the intelligence services). This is a documented limitation, not an equivalent of graph analysis.

## Reviewed so far
Scope/permission predicate (`scope.ts`), Ask routes and conversation store, Curator routes and consent handling, runtime on/off gating and indexer, provider endpoint guard and HTTP client, embedding store and scoped nearest-neighbour search, strong lexical search (the FTS5 expression is built only from quoted letter/number tokens, so query text cannot inject FTS syntax; scope and filters are SQL predicates applied before the candidate cap), the Ask planner's regular expressions (input is capped at 300 characters; 14 pathological shapes each plan in a few milliseconds once warm, test S-5), settings validation, admin route authorization (every `/admin/intelligence/*` route uses `requireAdmin`).

Second pass: constellation routes and cache (the focus parser bounds input to 200 characters and three types; the relation filter is a closed list; a cache hit is re-checked against the current scope before it is returned, and the key includes the member and the scope), and the real-library export tool (finding E-1).

## Not yet reviewed in depth (covered by existing tests only)
Theme classifier internals, intelligent-collection rule evaluation, admin review actions, and the Android adapter's error handling beyond its unit tests.

## Findings
| ID | Severity | Finding | Status |
|---|---|---|---|
| S-1 | Medium | `normalise()` squared raw components. A provider (loopback or approved LAN) returning huge magnitudes (for example `[1e200, 1e200]`) produced a NaN vector that was accepted and stored; tiny magnitudes underflowed to a zero vector error. A NaN in the index poisons rank comparisons. | **Fixed**: scale by max magnitude first and reject any non-finite result. Test S-1. |
| S-1b | Low | `scopedNearest` did not skip non-finite scores, so a corrupt stored vector could occupy a top-k slot. | **Fixed** (defence in depth). Test S-1b. |
| S-2 | Low | Response `index` values were sorted but not validated; duplicate or out-of-range indexes could attach a vector to the wrong document. | **Fixed**: indexes must be exactly 0..n-1 once each (or all absent). Test S-2. |
| E-1 | Medium (privacy) | `bench/export-real-library.ts` wrote the private metadata export with default permissions (directory 755, file 644), so other local accounts could read it. A symlinked directory under `data/` could also send it outside the gitignored tree. | **Fixed**: directory 700, file 600, and the real path must stay inside `data/` (the check runs before any chmod). Smoke-tested with a synthetic DB: modes 700/600, the `other`-kind library was excluded, and the symlink case was refused with exit 2. |
| R-1 | High (privacy) | onnxruntime 1.32.0 sends telemetry to `mobile.events.data.microsoft.com` from native code whenever a model session is created, so `server.py` and INSTALL_MODEL.md were wrong to say "no outbound connections". `disable_telemetry_events()` does not stop it. Found on the workstation with strace: 7 connections, while only synthetic text and the public model were loaded. | **Fixed**: `server.py` forces `ORT_DISABLE_TELEMETRY=1` (plus `HF_HUB_OFFLINE=1`) before the import. That setting gave 0 non-loopback connections in 12 traced runs. INSTALL_MODEL.md now requires an strace egress check, and test S-6 pins the import order. |
| E-2 | Medium (privacy) | The export selected libraries by kind alone, so a personal recording filed in a movies library would have been exported. It also exported content ratings (not on the owner's allowlist), had no tests, and could only write inside the repository. | **Fixed**: new allowlist module `metadataExport.ts`, with a per-library explicit opt-in (`--library`), no content rating, and a source-Home CLI (`scripts/export-library-metadata.ts`: read-only DB, 700/600, no overwrite, no symlink). There are 10 tests with canaries in every prohibited place. **Not run against any real Home.** |
| S-3 | Info | Capabilities advertise `similar: true` even when the engine is off. This is deliberate: it is the deterministic metadata method and sends nothing to any model. Documented and covered by a test. | Accepted |
| S-4 | Info | `http://0.0.0.0` and IPv4-mapped IPv6 hex spellings are refused even though they reach loopback. Fails closed. | Accepted |

## Verified by executable tests (`tests/intelSecurityAdversarial.test.ts`, 9 tests)
A disabled engine with a configured provider sends **zero** requests through reindex, tick, hybrid search and every member route (control: the same server is contacted once enabled, and goes silent again on disable); all Ask, Curator, themes and constellation routes answer 404; endpoint guard refuses wildcard, private, link-local, metadata-service, look-alike host, credential and scheme tricks; a LAN approval cannot be borrowed by another host, port or scheme.

Existing suites already cover delete-hidden oracles, candidate starvation, revocation on the next turn, conversation binding, hostile text, consent opt-out, and admin-only routes; they pass at this revision.
