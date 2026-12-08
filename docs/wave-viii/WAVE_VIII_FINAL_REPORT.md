# Wave VIII Final Refinement: report

Development GO. Production NO_GO. Wave IX not started.

## Revisions

| What | Revision |
| --- | --- |
| Accepted baseline (previous gated source) | d8e0b41c |
| Interpreted search, governor shadow, frozen set | 9d5337d0 |
| Fusion path, evaluator, pre-registration | d23f4477 |
| Evaluator: batched D embedding; confine.py exit code | 82ccefbe |
| **Final software-qualified revision** (evaluator timeouts) | **2e5f8650** |

Gates at 2e5f8650: release check 40/40 PASS with the Android SDK set, browser 30/30. Backend 1566, frontend 173, Android debug 353 passed at 9d5337d0 and d23f4477; the later commits touch only `bench/` (evaluator, soak wrapper) and docs. The gate log is `/mnt/project-files/wave-viii-final/evidence/release-check-2e5f8650.log`. The physical-device items P1 to P9 stay NOT_RUN.

## 1. Preservation

- Archive: `/mnt/project-files/wave-viii-final/preservation/helix-wave-viii-r-736c8ca4.tar.zst.age`, SHA-256 63b4a2519111d148e88a0688b887d70d658e984b91d4d06d90cbd497a68f73a2, encrypted to the owner's public recipient. No private key was requested or seen.
- Owner-reported (not verified by Claude): decryption, inner manifest, full-history restore and ancestry passed on the owner's side; the workstation, Drive and Seagate copies were checksum-verified.

## 2. Natural-language search

- Opt-in (`interpret=1`) on the Search screen only; classic search, filters and other clients are unchanged. It uses the existing Ask planner: no model dependency, bounded, read-only, permission-scoped.
- Fast paths kept: exact title, original title, title with year, credited name, and single words are never interpreted.
- Shown to the user: removable constraint chips, year and runtime editors, a "put back" action, an explicit note for unsupported terms (no country, language or mood metadata is invented), and "Search these words instead" and "Continue in Ask Helix".
- With semantic fusion on (`mode=hybrid`): reciprocal-rank fusion of the planner list and the semantic list under the same scope and filters. Meaning-only additions are labelled as inferred by the local model.
- Phone and tablet parity in Compose. The delete-hidden oracle is extended: 23 backend tests, 8 web tests, Android tests added.

## 3. Governor shadow

- Shadow only: `governorShadow.ts` and a read-only sampler. It starts no workload and changes no default policy. Playback, conversion and memory safety rules are untouched.
- Policy: multi-signal (memory, swap, IO and CPU pressure, CPU use, load), conservative fallback when a signal is missing, three-observation hysteresis.
- Workstation record, 60 minutes at 30 s (119 observations, 2026-12-07 18:35Z to 19:34Z, profile low). The sampler's final write did not happen, so `ended` is null; every observation through 19:34:33Z is on disk.

| Result | Count |
| --- | --- |
| Baseline policy would allow indexing | 48 |
| Shadow policy would allow indexing | 25 |
| Agree | 92 |
| Shadow stricter | 25 |
| Shadow looser ("opportunities") | 2 |
| CPU "full" pressure read 0 while the CPU was busy | 14 |

- Veto reasons: IO pressure 51, hysteresis 23, hard load 15, CPU busy 14, CPU pressure 14, memory pressure 1.
- Reading: CPU "full" pressure of 0 is not evidence of spare capacity (14 busy observations show it), so it is not used as a permit. Shadow results are for owner review before any policy change. SHA-256: shadow.jsonl 4ebebb73…7904, shadow-summary.json c3a07a9f…2fd82.

## 4. Final E5 evaluation

**Verdict: NOT_ADMITTED. The E5 campaign stops.**

- One completed run at 2e5f8650, existing multilingual-e5-small fp32, loopback only, 0 non-loopback connects, no downloads. Frozen set final-v1: 80 items (8 hidden, 10 sparse) and 80 queries, pre-registered before the run.
- Two earlier attempts aborted before writing any result, both harness problems and not quality results: a 400 (the diagnostic sent 72 documents against a 32-input limit) and a client timeout under load. Both are disclosed in `FINAL_E5_PREREGISTRATION.md`; the owner approved each fix, and neither fix touched ranking, rules or data.
- A plumbing dry run before pre-registration is also disclosed there.

nDCG@10 (discovery categories / known items):

| System | Discovery | Known item |
| --- | --- | --- |
| B1 scoped lexical | 0.159 | 1.000 |
| P planner only | 0.191 | 1.000 |
| H planner + hash control | 0.241 | 0.969 |
| E planner + E5 fusion | 0.365 | 1.000 |
| D direct cosine diagnostic | 0.340 | 1.000 |

| Check | Result |
| --- | --- |
| E over B1 | +0.207, CI [0.139, 0.273], PASS |
| E over P | +0.175, CI [0.101, 0.245], PASS |
| E over H | +0.124, CI [0.079, 0.172], PASS |
| Known item vs B1 (bound -0.02) | 0, PASS |
| Permission isolation | 0 hidden items in any system, oracle clean, PASS |
| No unsupported claims | PASS |
| Semantic path used | PASS (no degraded queries) |
| **Exclusions** | **FAIL: E returned 6 items of a stated excluded genre in its top 10; P returned 0. The rule requires E not worse than P.** |

- Per query, E against P over 80 queries: 52 improved, 6 regressed, 22 unchanged. Relationship queries are the weak spot (E 0.040 against P 0.304; 4 of 8 regressed).
- E's latency p50/p95 is 39/124 ms (P 12/56 ms). Model memory is 815 MiB at ready and 869 MiB peak, above the 600 MB budget.
- Interpretation: retrieval quality is clearly better than every control, including the hash control, but the pre-registered exclusion rule is not met, so semantic retrieval is not admitted and nothing is enabled. This report claims no eligibility.
- Evidence: `docs/wave-viii/evidence/final-e5/final-e5-summary.json` (everything except per-query rows; full file SHA-256 b631ff86…8c473 on the workstation) and the log hashes inside it.

## 5. Operations

- Soak: HOLD, never launched. Preflight ready (12 GB available, 149 GB disk, ports free, kernel memory limit probe verified). Self-test 7/7 at 82ccefbe after the exit-code fix (the first run failed one check because a kernel memory kill returned 137 instead of 97; fixed in `confine.py`).
- FFmpeg contention: NOT_RUN. The 1-minute load never fell below 1.0 in 13 checks across two windows (lowest 1.52 at 04:47Z, highest 24.43). Load-check log SHA-256: 6a8283a5…50a0 (second window). The condition was not relaxed.
- Real-library evaluation: NOT_RUN. No real Home database, Phoenix or Z8 was accessed. No new system dependencies. No reboot or configuration change.

## 6. Blockers and owner decisions

1. Exclusions: decide whether to fix excluded-genre leakage in the fusion path as ordinary product work (the E5 campaign itself is closed).
2. Memory budget: 815 MiB against 600 MB.
3. Governor: review the shadow record before any change to the operating policy.
4. Soak window and FFmpeg test need a quiet host (load below 1.0) and the owner's start.
5. Physical-device checks P1 to P9 and the owner-controlled signing key.
6. Production remains NO_GO.

## Owner-review package

`scripts/owner-review.sh` regenerates the package. New for review: the Search screen with constraint chips on web, phone and tablet (`in-t11l-06` tablet shot), the search results and evidence under `/mnt/project-files/wave-viii-final/`.
