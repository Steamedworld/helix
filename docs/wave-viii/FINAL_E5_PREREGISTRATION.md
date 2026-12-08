# Final narrow E5 evaluation: pre-registration

**Status:** pre-registered before any real-model inference on the final set. Written 2026-12-07, Wave VIII final refinement, under the owner directive of 17:53Z.

## Scope and what this evaluation is not

- **Model:** only the existing `intfloat/multilingual-e5-small` fp32, at revision `614241f6`, already installed on the workstation. No downloads and no quantized artifacts.
- **Earlier results:** all of them are preserved. The VIII-Q held-out decision and the VIII-R fresh-set decision are not rewritten.
- **Data:** the held-out (`frozen.v1`) and fresh (`fresh.v1`) sets are **not reused**.
- **Run:** once. `bench/final/evaluate.ts` creates its result file exclusively and refuses a second run.
- **If E fails:** E5 stays **NOT_ADMITTED** and the E5 evaluation campaign stops.
- **If E passes:** the result means **retrieval-quality eligibility only**.
  - The fp32 memory budget is still unsatisfied.
  - Semantic retrieval is not enabled by this result.

## The set: `final-v1`

- **Contents:** 80 queries and 80 items. Of the items, 72 are visible and 8 are hidden fixtures in a library the searching member cannot see. 10 visible items have no overview (sparse).
- **Query categories:**

| Category | Queries |
| --- | --- |
| paraphrase | 16 |
| multilingual (es, fr, de, it, pt) | 14 |
| relationship ("something like …") | 8 |
| exclusion | 12 |
| sparse | 6 |
| known_item | 12 |
| ambiguous | 6 |
| hidden_probe | 6 |

- **Authorship, kept separate from the planner:**
  - `bench/final/finalSet.data.ts` was written by a separate author.
  - That author was instructed not to open the planner, its theme taxonomy or lexicon, or any earlier benchmark set, and used their own topic vocabulary of 14 topics.
  - The author reported opening no repository file other than the one they created.
- **Judgments** (`bench/final/finalSet.ts`):
  - They come only from the authored labels and each query's stated constraints: topic, excluded genre or topic, years and length.
  - For relationship and ambiguous queries, the author hand-picked the relevant items.
  - Hidden items are never relevant.
- **Freeze:**
  - The SHA-256 of the items, queries and judgments is in `bench/data/final.v1.json`.
  - It was committed in `9d5337d0`, before this evaluator or the fusion path existed.
  - The evaluator refuses to run if the hashes differ.

## Systems: the actual production path

Every system except D is `GET /api/v1/search` on a real Helix server (`buildServer`), called as a non-admin member who can see one library.

| System | Request | Provider |
| --- | --- | --- |
| **B1** strong lexical | `mode=strong` | none |
| **P** planner, strong-lexical fallback | `mode=strong&interpret=1` | none |
| **H** P plus semantic fusion, hash control | `mode=hybrid&interpret=1` | deterministic hashing embedder, 384 dimensions |
| **E** P plus semantic fusion, real model | `mode=hybrid&interpret=1` | multilingual-e5-small fp32 on loopback |
| **D** direct e5 cosine | none (diagnostic only, never admitted) | the same e5 provider |

**What P, H and E share:**
- the code path (`nlSearch.runInterpreted`)
- the permission scope
- the hard predicates (`planFilters`: kind, genres, exclusions, years, length, creators, not-seen, and strict theme exclusion)
- the candidate budget: `FUSION.listDepth = 60` per list
- the fusion: reciprocal rank, k = 60, ties broken by id
- the query text: as typed
- the document text: the Helix knowledge document

Only the embedding provider differs between H and E.

**Non-discovery intents** (known title, creator, plain words) use the existing search modes:
- P uses strong lexical.
- H and E use the existing weighted hybrid, with the exact-title guard.

## Metrics

- **Primary metric:** nDCG@10 per query.
- **Discovery set (DISC):** paraphrase, multilingual, relationship, exclusion, sparse and ambiguous; 62 queries.
- **Known-item set (KI):** 12 queries.
- **Hidden-probe queries:** used only for the permission checks.
- **Statistics:** paired bootstrap over queries, 10,000 iterations, seed 20261207, 95% interval.

## Admission rule

E is **RETRIEVAL_QUALITY_ELIGIBLE** only if every check below passes. Otherwise it is **NOT_ADMITTED**.

| Check | Requirement |
| --- | --- |
| Absolute | mean(E − B1) on DISC ≥ **+0.10**, and the 95% CI lower bound > 0 (unchanged from earlier waves) |
| Incremental over P | mean(E − P) on DISC ≥ **+0.03**, and the 95% CI lower bound > 0 |
| Incremental over H | mean(E − H) on DISC ≥ **+0.03**, and the 95% CI lower bound > 0 |
| Known items | mean(E) − mean(B1) on KI ≥ **−0.02** |
| Exclusions | 0 returned items violate an exclusion the system recognised (its own `exclude-genre` chips, checked against catalogue genres). E's top-10 violations of the query's stated excluded genre must not exceed P's. |
| Permission isolation | 0 hidden items in any response of any system, and the delete-hidden oracle holds for E (34 queries re-run after deleting the hidden library return identical id lists) |
| No unsupported claims | every `fact` reason in E's answers matches the catalogue (genre, year, runtime ±1 min, credited name), and no understood chip is outside the closed set (theme, genre, year, runtime, creator, similar, unwatched, taste, exclude, kind, text) |
| Semantic actually used | no E response reports `degraded` |

## Reporting

- per-system tables by category
- per-query paired deltas (E−P, E−H, E−B1) with improved, regressed or unchanged
- failure categories:
  - not_read_as_discovery
  - exclusion_not_recognized
  - topic_exclusion_depends_on_taxonomy
  - topic_not_recognized_by_planner
  - sparse_metadata
  - known_item_displaced
  - no_relevant_visible
- p50 and p95 latency per system

## Disclosure: plumbing dry run before this document was committed

- **What ran:** one `--dry-run` of the evaluator, with no real model. E was replaced by a second hashing embedder, so E equals H by construction.
- **Why:** to check the plumbing. It ran after the set was frozen and after the rule constants were written in `evaluate.ts`, but before this document was committed.
- **Where the output is:** `docs/wave-viii/evidence/final-e5/dry-run-plumbing.json`, preserved unedited.
- **What it showed** on DISC / KI nDCG@10:

| System | DISC | KI |
| --- | --- | --- |
| B1 | 0.159 | 1.000 |
| P | 0.191 | 1.000 |
| H | 0.241 | 0.969 |
| D(hash) | 0.137 | 0.917 |

- **Nothing changed after it:** no threshold, parameter, query form, document form, fusion setting or code that affects ranking was changed. The only edits after the dry run are this document and evidence files.
- **What this means for interpretation:** B1, P and H are now known on this set before E is run. The incremental rule over H exists for exactly this reason: E must beat a control whose score is already public.

## Disclosure: aborted first attempt and harness fix (2026-12-08)

- **What happened:** the first workstation attempt (2026-12-07 18:34Z, revision d23f4477) exited after 24 s with "Provider answered 400". It wrote no `evaluation.json` and printed no metric. The output directory is empty.
- **Cause:** the D diagnostic embedded all 72 visible documents in one request. The embedding server refuses more than 32 inputs per request. The runtime indexer batches, so the E index itself had built.
- **Fix:** `evaluate.ts` now embeds the D documents in batches of 16. Nothing else in the evaluator changed: no threshold, rule constant, query form, document form or fusion setting. The frozen set is untouched.
- **Check of the fix:** two further `--dry-run` executions (hash embedder, no real model). Their output is identical to `evidence/final-e5/dry-run-plumbing.json` apart from timings.
- **Owner decision:** the owner chose "Fix batching, then run once" on 2026-12-08 00:33Z. The abort does not count as the run; exactly one completed run is allowed.
- **Evidence of the abort (workstation, SHA-256):** evaluate.console.log 6201fef385d1204221e8704c24d51322b15a237ef58db21e2869c790ce8e94bc; run.log 5d8f7be828b806973ec3eddc2f28018d31efca7b8de47ea79d1916eb4ac5c29b; server.strace f6767272815ecbbfec3678f21fac8daf1ef6034ac74cd7e6440518a1edd768a6.

## Disclosure: second aborted attempt and timeout change (2026-12-08)

- **What happened:** the second workstation attempt (2026-12-08 01:02Z, revision 82ccefbe) exited after 105.6 s with "Provider timed out". It wrote no `evaluation.json`. The host was loaded (CPU pressure some about 54 to 59, swap full) and the model took 39.6 s to load. The server logged 16 requests served, 0 timeouts, 0 crashes and 1 dropped by a client that gave up, which fits a client-side timeout. Which call timed out is not confirmed.
- **Change:** `evaluate.ts` now sets the E provider's query and batch timeouts to 120 s (defaults were 3 s and 30 s). Nothing else changed: no threshold, rule constant, query form, document form, fusion setting or set content.
- **Owner decision:** the owner chose "Raise timeouts, run once more" on 2026-12-08 04:10Z. Neither abort counts as the run; exactly one completed run is allowed. If this attempt also aborts without a result, the E5 evaluation is recorded NOT_RUN and NOT_ADMITTED stands.
- **Evidence of the second abort (workstation, SHA-256):** evaluate.console.log d8d6b920c38f9e9ce95c0c6e4abf8fac331b43d5c0aae257853d2bf6d72f5358; run.log 7aa4854c70f501ae7e9952b323c94be23528821f11737e3756290d1f897cfaa1; server.strace 38394c28f9c4fcb09ea7e630588730cc78b127edba9355896923ce908dae8cc5; status.samples 8fe762b380808b33a15812f88835752d6755457d8eaa3d72e9d99d7389c0d219.
