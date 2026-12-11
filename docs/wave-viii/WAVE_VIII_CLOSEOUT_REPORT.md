# Wave VIII closeout report

Development GO. Production NO_GO. Wave VIII feature development is closed. No Wave IX implementation has started; the Wave IX proposal awaits owner review (`docs/wave-ix/WAVE_IX_PROPOSAL.md`).

## 1. Revisions

| What | Revision |
| --- | --- |
| Previous qualified revision (accepted by the owner, preserved independently in the first archive) | 2e5f8650 |
| **Final qualified source revision** (exclusion fix and its tests) | **05136560** |
| Documentation head (this report and the review documents; no source change) | recorded in the final message and the preservation receipt |

Between 2e5f8650 and 05136560 the only changes are the exclusion fix, its tests and the two new disclosure strings on web and Android, plus the read-only governor analysis script. No provider, model, settings, evaluator or benchmark file changed, so the semantic path is exactly as admitted: off by default (`DEFAULT_SETTINGS`: intelligence off, no embedding provider), e5 NOT_ADMITTED.

## 2. Exclusion defect resolution

See `docs/wave-viii/EXCLUSION_DEFECT_RESOLUTION.md`. In short: the planner did not read some exclusions (contractions, "nothing set in a war", repeated cues, filler words), nothing said so, and semantic fusion could then add excluded-genre titles. Now every cue is read in six languages, an unreadable exclusion is disclosed and stops inferred additions, genre-less and unclassified titles are left out of exclusion queries with a disclosure, and the same strictness applies in ordinary search, Ask Helix (including follow-ups) and intelligent collections. 31 new backend tests (22 fail on the old code), plus web and Android tests.

## 3. Release gates and test runs at 05136560

| Check | Result |
| --- | --- |
| Release check (40 gates, Android SDK present) | 40/40 PASS (`/mnt/project-files/wave-viii-final/evidence/release-check-05136560.log`) |
| Browser qualification | 30/30 |
| Backend tests | 1611 passed (113 files) |
| Frontend tests | 174 passed (33 files) |
| Android | Gates `native_client_core_tests`, `native_android_build`, `native_intelligence_parity` pass inside the 40/40 run. A separate `testDebugUnitTest` run over all modules: 0 failures; per module cinema-demo 137, cinema-helix 46, android-common 3, and the JVM core modules 104 (auth 20, cast 6, data 10, design 10, network 20, offline 14, playback 24). Both new tests pass. (The earlier "353" total used a different counting method and is not reconciled with these per-module figures; the known `testReleaseUnitTest` failure in cinema-demo predates this work and is not gated.) |
| Permission isolation | gates `intel_permission_isolation`, `intel_security_adversarial` pass; new exclusion tests include a hidden-library check |
| Production demo exclusion | import-graph test passes; the production bundle contains none of Perihelion, Alder Row, okafor, "Demonstration", "Design review", "Simulate" |
| No semantic enablement | defaults unchanged (intelligence off, no provider); no provider, model or settings file differs from the admitted revision; tests run with the hash control provider only |
| Exact revision and artifacts | source 05136560; no APK built or signed in this task, so no new artifact provenance exists; the earlier APK checksums in the first archive are unchanged and still refer to older builds |

GitNexus change analysis for the fix reported HIGH risk (planner, strict predicates, and Android UI symbols change together); it was mitigated by the full backend, frontend and Android suites, the 40 gates and 31 targeted tests, all passing. `planFilters` and `runInterpreted` returned UNKNOWN impact and were confirmed by text search: callers are `candidates` in `ask/execute.ts` and the `/search` route.

## 4. E5 campaign closure

multilingual-e5-small stays NOT_ADMITTED. The semantic evaluation campaign is closed. Preserved and untouched: the original and later benchmark results, the failed exclusion evidence (`docs/wave-viii/evidence/final-e5/`), the hash negative controls, the admission decisions, model and runtime provenance, and the provider infrastructure. No model was downloaded, tuned or re-evaluated, no threshold changed, semantic and hybrid retrieval were not enabled.

## 5. Governor shadow review

See `docs/wave-viii/GOVERNOR_SHADOW_REVIEW.md`. 59.5 minutes, 119 observations, all signals available. The baseline would have indexed 48 times, the proposal 25 times; only 2 observations were extra opportunities and 25 were stricter holds (mostly I/O pressure the baseline ignores). Recommendation: a veto-only layer, off by default, same thresholds, release a veto after four permissive observations, baseline fallback when CPU signals are missing, never treat CPU "full" pressure of 0 as spare capacity (it read 0 in all 21 busy observations). No playback or conversion was active in the record, so those protections were not exercised. The default governor is unchanged and pressure-aware indexing is not active. Activation needs a separate owner approval.

## 6. Preservation status

- Existing archive (built at 736c8ca4, SHA-256 63b4a2519111d148e88a0688b887d70d658e984b91d4d06d90cbd497a68f73a2): owner-reported decryption verification, full-history restore and ancestry pass, and checksum verification of the workstation, Drive and Seagate copies. It does not contain 2e5f8650, 05136560 or this closeout.
- New standalone archive at the documentation head, same age recipient, full history (so it contains the first archive's revisions): built and encrypted in this task; the checksum is in the preservation receipt under `/mnt/project-files/wave-viii-final/preservation-closeout/`. **Not yet verified or copied by the owner.** Read-back checksum evidence for the workstation, Drive and Seagate copies of this new archive is pending; no such backup is claimed. The private recovery key was never requested or touched and stays with the owner.

## 7. Outstanding qualification (visible, not blocking independent development)

- Physical devices P1 to P9, Fire member switch, sign-out, picture-in-picture, tablet landscape, Android TV, owner-controlled signing key: NOT_RUN.
- Operational: 24-hour soak HOLD (preflight ready, self-test 7/7, never launched); FFmpeg contention test NOT_RUN (the 1-minute load never fell below 1.0 in the checks made; conditions not relaxed).
- Real-library evaluation: NOT_RUN; no real Home database, Phoenix or Z8 touched.
- TV intelligence: deferred.

## 8. Wave VIII closure ledgers

| Ledger | State |
| --- | --- |
| Software qualification | QUALIFIED at source revision 05136560: 40/40 gates, browser 30/30, backend 1611, frontend 174, Android gates and module tests as above. Development GO. |
| Model admission | multilingual-e5-small NOT_ADMITTED (original benchmark, fresh set and final set; failed exclusions check). Semantic and hybrid retrieval stay off. Campaign CLOSED. Deterministic intelligence is the accepted product path. |
| Physical qualification | INCOMPLETE: no physical-device, TV, signing or upgrade-install evidence. Tracked separately. |
| Operational qualification | INCOMPLETE: soak HOLD, FFmpeg contention NOT_RUN, real-library evaluation NOT_RUN, governor shadow reviewed (recommendation awaiting approval, nothing activated). |
| Production admission | NO_GO. |

Open decisions for the owner: approve or change the governor recommendation; approve the Wave IX proposal and its decisions (section 8 of the proposal); the soak window; verify and copy the new archive.

## 9. Wave IX architecture proposal

`docs/wave-ix/WAVE_IX_PROPOSAL.md`: a deterministic, local-first administration layer (probes, a fixed rule table, a findings ledger, a closed list of previewed and approved maintenance actions) in six phases from proactive health to safe scheduled maintenance. AI optional; no autonomous destructive operation. For owner review; nothing implemented.
