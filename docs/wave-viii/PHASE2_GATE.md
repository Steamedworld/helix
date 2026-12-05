# Wave VIII Phase 2 gate: Media Constellations

Status: software gate PASS (backend and web). Physical rendering: NOT_RUN. Native phone and tablet: NOT_DONE (see gaps).

## What shipped

* Versioned taxonomy v1: 29 themes, each with a plain definition and a four-language lexicon (`services/intel/taxonomy.ts`). Models and metadata cannot add themes.
* Deterministic classifier. Every assertion is INFERRED, has verbatim evidence from the item's own stored metadata, and is re-verified against current metadata before display.
* Scoped relationship builder. Nothing is precomputed globally. Candidate selection, ranking, top-k, counts and labels run on rows already restricted to the viewer's scope; ties break on id.
* Relationship types: theme, creator, shared theme, same creator, same cast, similar meaning (only when a real embedding model is serving), different treatment of a shared theme, themes that appear together. Provenance: catalogue fact, inferred, similarity, administrator-confirmed.
* Administrator review of theme assertions and relationships. Decisions are durable, applied at read time, and survive every rebuild.
* Cinema OS: constellation screen (Stage backdrop, Keys for filters, Inspector explaining why two works connect, accessible list alternative that is the default on narrow or reduced-motion screens, bounded map, honest empty and sparse states, return navigation). Entry from the title page and a theme index.

## Evidence

| Check | Result |
|---|---|
| Backend full suite | 1449 pass in 99 files (baseline 1408) |
| Phase 2 backend tests | 19 pass (`tests/intelConstellations.test.ts`) |
| Web tests | 151 pass, 10 new (`cinema/constellation.test.tsx`) |
| Evidence validity | every returned snippet is a verbatim substring of current stored text (test) and classifier evidence verifies 100% on the synthetic corpus |
| Deterministic ordering | identical JSON on repeat; edges ordered by strength then id |
| Delete-hidden oracle | byte-identical output with and without the hidden library, for 3 title, 2 theme and 1 creator foci, and the theme list |
| Candidate starvation | 120 stronger hidden matches cannot displace the visible connections |
| Permission revocation | scope shrink returns nothing; a cached entry is re-resolved against the current scope; a title that moves to a hidden library disappears |
| Cache freshness | key covers member, exact libraries, scope-local catalogue revision, classification revision, review revisions, taxonomy version, request and model identity; metadata edits invalidate; other members never share entries |
| Administrator rejection | persists after deleting all derived data; clearing restores; accepted assertions are admin provenance |
| No provider | all of the above run with no embedding provider; similarity edges appear only when a model is serving |
| Payload limits | at most 40 nodes, 60 edges, 8 per relation; map draws at most 24 neighbours; the true scope-local total is still reported |
| Wave VII regression | existing backend and web suites unchanged and green |

### Inference relevance (synthetic corpus, `bench/themes.ts`)

Shipped operating point (one distinct description term asserts at strength 0.40, shown as weak evidence):

* Overall precision 0.998, recall 0.957, F1 0.977 over 480 public items.
* By language: en 1.000 / 0.965, es 1.000 / 0.983, fr 1.000 / 0.944, de 0.984 / 0.925 (precision / recall).
* Items with no description: zero assertions. Hidden-only themes asserted on public items: zero.
* A stricter 0.45 point (two terms needed) gives precision 1.0 but recall 0.002 on this corpus, because template descriptions use one concept word. It is reported, not shipped.

Limits that matter. The lexicon was revised once after reviewing false positives on this corpus (removed ambiguous setting words such as desert and mountain, narrowed rival and refugee terms), and it was authored in the same project as the corpus, so these numbers are an upper bound. They show the mechanism works and that evidence is always valid. They are not a claim about real libraries: real-library relevance is NOT_RUN until the owner reviews a sample.

### Latency (cloud container, 480-title synthetic library, no model)

First classification of the whole library 0.9 s (done in chunks of 40 that yield to the event loop, at most 400 titles per request). Title constellation p50 5 ms, p95 8 ms. Theme view 4 ms. Workstation numbers: NOT_RUN (machine busy).

## Known gaps

* Not derived, and stated in the product rather than guessed: narrative structure, cinematic tradition, cultural and historical context, atmosphere and tone. The metadata Helix stores does not support them.
* Native Android phone and tablet constellation screen: NOT_DONE. Needs the Android toolchain (no JDK on the workstation). The API is documented in `docs/wave-viii/NATIVE_API.md`; the web surface must not be described as native parity.
* TV: not in scope until TV admission.
* Physical rendering on devices: NOT_RUN. The map uses plain SVG with a fixed node cap, but frame rate on constrained hardware is unmeasured.
* Embedding-assisted classification: not enabled. Only the deterministic classifier ships; embeddings contribute similarity edges only.

## Change-impact note

The GitNexus graph is not available in this cloud environment, so targeted call-site analysis was used instead. Edits to existing code are additive only: one extra field on `GET /discover/capabilities`, one route registration in `server.ts`, three new admin routes in `intelligence.ts`, one optional field on the web `DiscoveryState`, one conditional Key on the title page, and one route entry in each Cinema router. No existing function signature changed. Existing backend and web suites pass unchanged.
