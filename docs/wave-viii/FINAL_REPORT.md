# Wave VIII "Helix Intelligence": final report

Branch `integration/helix-intelligence`, head af843146, baseline `integration/helix-cinema-os` @ 3941243a. No master merge, no deploy. **Production: NO_GO.** Development: GO.

## Delivered (all optional, off by default, local-first, no model downloads)
1. **Discovery**: strong scoped lexical search, hybrid ranking seam, similar titles, provider seam with endpoint guard.
2. **Media Constellations**: 29-theme taxonomy (4 languages), verbatim-evidence classifier, scope-local bounded graph, admin theme/relationship review that survives rebuilds.
3. **Personal Curator**: opt-in history use, private weights-only profile deleted on opt-out, diverse picks with reasons, overlooked titles, viewing programmes, intelligent collections.
4. **Ask Helix**: deterministic multilingual planner, closed read-only scoped executor, ephemeral member-bound conversations, honest unsupported/relaxation answers, optional validated plan assistant (none shipped), rate limit and concurrency gate.
5. **Local Intelligence Engine**: resource governor (hardware profiles, playback/load/overnight holds), resumable indexing, dual-index activation and rollback, Helix Control → Intelligence panel with theme review. No download control.

## Evidence
* Backend 1495 tests (baseline 1408), frontend 167 (baseline 137), all passing. 36 Wave VIII gate-doc'd tests per phase in `docs/wave-viii/PHASE*_GATE.md`.
* Delete-hidden oracle passes for search, constellation, curator and Ask. Cache re-resolves ids against current scope.
* Release check (full): 31 gates pass. Failures and non-runs below.

## Release check results (final run, then fixes)
| Item | Result |
|---|---|
| lint | FAIL, fixed in af843146 (my irregular-whitespace regex); re-lint of that file clean |
| browser_qualification | **FAIL 29/30** (twice, then not re-run in full gate): `axe: login has no serious/critical violations`, colour contrast on the sign-in screen (Name label, field, h1). Login screens (`Entry.tsx`, `ProductionEntry.tsx`) and all CSS are unchanged from baseline, which was 30/30. Suspected cause: axe sampled while the entry fade-in animation (`cosIn .6s .4s`) was mid-fade under CPU load; the failing count varied 6 then 7. **Not proven**: a baseline rerun in a worktree returned NOT_RUN (no built assets), so this is unresolved and the gate is not claimed as passing. |
| native_android_build | NOT_RUN: Android SDK unavailable in the cloud |
| Physical P1 to P9 | NOT_RUN (physical devices) |
| 35 Wave VII gates | 33 of the gates run here passed; the browser gate failed as above and Android build is NOT_RUN. Full 35/35 is NOT re-established. |

## BLOCKED / NOT_RUN
* Real-model semantic quality (e5-small vs bge-small): BLOCKED, no model admitted or downloaded. All quality numbers (theme classifier, curator 0.46 vs 0.23 baseline, Ask) are synthetic only.
* Workstation latency and FFmpeg transcode contention: NOT_RUN (workstation load 6 to 16, required below 1.0). Governor numbers are reasoned from the i5-7500T, not measured under load.
* 24-hour soak: NOT_RUN (needs an explicitly authorised test Home).
* Native Kotlin parity for Phases 1 to 5: NOT_DONE (no JDK). Routes are documented in `docs/wave-viii/NATIVE_API.md`; TV surfaces deferred.
* Impact analysis: GitNexus unavailable in the cloud; call sites checked by targeted search, recorded in gate docs.

## Known limits
* Theme tags are inferences from descriptions and can be wrong; they are labelled INFERRED with verbatim wording. Valid ids do not mean correct tags.
* Ask Helix recall on real queries is unmeasured; the owner review sample is the planned check.
* Classic console has no Intelligence section.

## Wave IX recommendation
1. Fix or explain the login contrast gate (reproduce on baseline on the workstation, wait for animation end in the test), restoring 30/30 and 35/35.
2. With the owner's authorisation, admit one model (e5-small) from a local file on a loopback endpoint, run the real-model benchmark, review sample of 20 to 30 queries, and measure governor timings on a quiet workstation.
3. Native Kotlin parity for Constellation, Curator, Ask (phone/tablet first, TV after).
4. Authorised-Home 24-hour soak, then decide supervised beta.
