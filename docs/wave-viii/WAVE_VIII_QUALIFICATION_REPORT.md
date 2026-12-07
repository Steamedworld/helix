# Wave VIII-Q qualification report

Branch `integration/helix-intelligence` on `Steamedworld/helix`. **Final authoritative (tested) revision: `131054fe86812d1a302033232f1d7af55284d26d`.** This report and its evidence files were committed on top of it as a docs-only commit (§15). The protected Wave VII baseline `3941243a` is unchanged. There was no master merge and no deploy.

## Verdicts (kept separate on purpose)
| Question | Verdict |
|---|---|
| Implementation complete (Wave VIII five phases + native phone/tablet parity) | **YES**, with TV intelligence deferred by directive |
| Software qualified (all release gates at one revision) | **YES at `131054fe`**: release check 40/40 PASS (the 35 Wave VII gates plus 5 new intelligence gates); backend 1517, frontend 167 and Android 338 tests all pass; browser 30/30 |
| Real-model qualified (multilingual-e5-small) | **NO: NOT_ELIGIBLE** on the preregistered rule (fp32 and int8). Deterministic discovery stays the default; semantic stays off |
| Physically qualified (workstation resource safety, soak, devices) | **NO: INCOMPLETE.** The ffmpeg contention test and quiet-machine timings are NOT_RUN (load never below 1.0). The 24 h soak is NOT_RUN pending host confirmation. No device tests were run this wave |
| Production admitted | **NO_GO** |

Development: GO. Wave VIII qualification: IN_PROGRESS (physical items open). Wave IX: HOLD.

## 1. Revision reconciliation
- `FINAL_REPORT.md` recorded `af843146` as the source revision. The remote head was `9d81fd03`; the two commits after `af843146` (`b120d71f`, `9d81fd03`) are documentation only.
- The Wave VIII gate run had tested `7c1d567c`; `af843146` then changed source (a lint fix in `knowledgeDoc.ts`) and overwrote the historical Wave VI browser evidence with a failing run. That evidence is restored from `3941243a`.
- Every Wave VIII-Q checkpoint below is a non-force fast-forward on `integration/helix-intelligence`. The remote was verified equal to local after each push.

| Checkpoint | Content |
|---|---|
| `cff376b8`, `b6f54ce2` | A: login contrast root cause and test synchronisation fix |
| `9b5f2620`, `d7f0d426` | C/G: native phone/tablet intelligence, Robolectric screens, visual fixes |
| `f17c0a9a`, `34b2eb3a`, `a08504a2` | H: security fixes and adversarial tests |
| `2b6c4b6f` | B: five intelligence release gates |
| `f0675a0a` | onnxruntime telemetry fix, allowlisted metadata export, soak plan |
| `131054fe` | G: executable web visual review and six fixes; deterministic governor control test. **Final tested revision** |

## 2. Login accessibility (workstream A)
**Root cause, from evidence: test synchronisation.**
- Wave VII `3941243a` and Wave VIII `9d81fd03`, both freshly built, fail the login axe check the same way (3 of 3 runs each). So this is not a Wave VIII regression.
- The gate ran axe about 100 ms into the sign-in container's 0.3 s fade-in. axe folds ancestor opacity into contrast, so it measured an effective opacity of 0.58–0.67.
- Probe, 10 runs per mode per revision:

| Motion setting | Early sample | After animations finished |
|---|---|---|
| Ordinary motion | violated 10/10 | violated 0/10 |
| `prefers-reduced-motion` | violated 0/10 | violated 0/10 |

**Fix.** An explicit settle condition: fonts are ready, no running or pending Web/CSS animations, then two painted frames. It has a 10 s limit and the check fails if the page never settles. A 400 ms sleep was removed. No rule was disabled and no violation filtered. The page is unchanged.

Evidence: `docs/wave-viii/LOGIN_CONTRAST_ROOT_CAUSE.md` and the probe JSON.

## 3. Browser qualification
**30/30 PASS**, in every run since the fix:
- three consecutive full runs at the Wave VIII tree;
- the release-check run at `131054fe`;
- a standalone run at `131054fe`, recorded in `docs/wave-viii/evidence/browser-qualification.json` (Chromium via Playwright, axe-core 4.10.2).

The Wave VI historical evidence file is restored and is no longer overwritten.

## 4. Release gates
Full release check at `131054fe`: **40/40 PASS**. Summary: `docs/wave-viii/evidence/release-check-131054fe.txt`. All gates ran at one revision in one invocation, in the cloud lane (Android SDK 35, Gradle 8.14.3).

**35 preserved gates.** smoke_harness, docs_no_leak_scan, typecheck, lint (repo-wide, no per-file substitution), build, backend_tests, frontend_tests, invite_pairing_real_http, source_sharing_real_http, credential_lifecycle_real_http, multi_home_playback, media_compatibility, native_api_contract, native_auth, native_continuity, native_client_core_tests, native_client_real_home, **native_android_build** (previously NOT_RUN, now PASS), **browser_qualification** (previously 29/30, now 30/30), captured_log_leakage, offline_encryption_at_rest, offline_resume_continuity, device_playback_repairs, web_progress_revisions, playback_revocation, offline_authorization, cast_authorization, legacy_migration_report, offline_quality_artifacts, connect_receivers_and_adapters, legacy_credential_retirement, migration_upgrade_integrity (DB upgrade), credential_scope_separation, gradle_dependency_integrity, apk_packaging_exact_revision.

**5 new intelligence gates.**
| Gate | Checks |
|---|---|
| intel_permission_isolation | delete-hidden oracles, starvation, revocation for search, similar, constellations, curator, Ask |
| intel_engine_governor | off by default, governor holds, resumable indexing, dual index and rollback, admin-only |
| intel_security_adversarial | disabled engine sends nothing, hostile provider and endpoint refusal, bounded planning, no runtime telemetry, export allowlist |
| intel_benchmark_framework | frozen corpus, splits, oracle (harness integrity only; never model quality) |
| native_intelligence_parity | Kotlin API contract, adapter mapping, layout |

**Earlier run at `f0675a0a`: 39/40.** backend_tests failed on one new test of mine: it expected indexing to run while the live load average on the busy runner made the governor hold, which is correct behaviour. The test now injects deterministic governor signals; nothing was suppressed. Physical P1–P9 remain NOT_RUN, as always reported separately.

## 5. Test totals at `131054fe`
| Suite | Tests | Wave VII baseline |
|---|---|---|
| Backend (vitest, 105 files) | 1517 pass | 1408 |
| Frontend (vitest, 32 files) | 167 pass | 137 |
| Android JVM and Robolectric (`testDebugUnitTest` + core `test`) | 338 pass, 0 skipped | 294 |
| Browser qualification | 30/30 | 30/30 (Wave VII recorded) |

Android by module: cinema-demo 131, core-offline 64, cinema-helix 36, core-playback 26, core-data 22, core-auth 20, core-network 20, core-design 10, core-cast 6, android-common 3. The release variant of the cinema-demo screenshot tests is not a valid configuration: Compose's test manifest is debug-only. It is not counted.

## 6. Native phone/tablet intelligence parity (workstream C)
**Surfaces.** Semantic Discovery (Words/Meaning modes with honest Off/Failed states), Media Constellations (a bounded map plus a list alternative and an inspector), Personal Curator (consent, profile and reset, viewing programme), Ask Helix (conversation, ended and limited states), and an "Explore connections" and similar-titles view on Detail.

**Architecture.**
- The Home ranks, filters and explains. The client never re-ranks and stores no intelligence data, and has no native intelligence database.
- Provenance (fact, inferred, similarity, admin) is always visible.
- Media3, MediaVault, auth, download workers, offline, progress revisions, Helix Connect and household isolation are untouched.
- TV intelligence is deferred.

**Tests.** 26 JVM tests: 9 for the API contract, 12 for the adapter mapping and 5 for constellation layout. 18 Robolectric UI tests use synthetic fixtures.

**Android lane.** Separately provisioned cloud environment: SDK 35, Gradle 8.14.3. Nothing was installed on the owner's workstation.

**Release build.** It contains 0 demo classes, checked on the release APK.

## 7. Real-model benchmark (workstream D), workstation, real inference
Model: `intfloat/multilingual-e5-small` at revision `614241f622f53c4eeff9890bdc4f31cfecc418b3`.
- Licence: MIT, verified on the model card and the hub API.
- Architecture: 384 dimensions, 512 positions, Unigram tokenizer, mean pooling.
- Files: all 12 match the hub's SHA-256. fp32 `onnx/model.onnx` is `ca456c06…c8665`. The official int8 `model_qint8_avx512_vnni.onnx` is `dd476dd0…a2d88`; it targets AVX-512 VNNI, which this CPU lacks, so its speed figures are off-target.
- Prefixes are applied by Helix only. The server's output equals direct model output (cosine 1.000000).

Runtime: onnxruntime 1.32.0 (MIT), tokenizers 0.23.3 (Apache-2.0) and numpy 2.5.5, in an isolated venv outside the repository. Every wheel was pinned by SHA-256. huggingface-hub was deliberately not installed.

Integrity of the run:
- All 1100 documents and 1200 queries went through the counted provider with zero failures.
- fp32 was declared the primary candidate before any held-out result was seen. Nothing was tuned on the held-out split.
- The corpus is synthetic and template-generated: 620 items in 4 languages, 194 queries. **These are not real-library results.**

**Preregistered rule** (held-out thematic + negation, hybrid minus B1 nDCG@10 must be at least +0.10 with the CI excluding zero, known-item regression at most 0.02):
| Candidate | Δ nDCG@10 | 95% CI | Known-item Δ | Outcome |
|---|---|---|---|---|
| e5 fp32 | −0.110 | [−0.192, −0.039] | 0.000 | NOT_ELIGIBLE |
| e5 int8 | −0.119 | [−0.203, −0.043] | 0.000 | NOT_ELIGIBLE |
| hash embedder (negative control) | −0.101 | | | fails, as intended |

Overall, all splits (CIs are computed only for the rule delta):
| System | nDCG@10 | Recall@50 | MRR |
|---|---|---|---|
| B0 (Wave VII lexical) | 0.350 | 0.434 | 0.332 |
| B1 (strong scoped lexical) | 0.585 | 0.602 | 0.728 |
| e5 semantic fp32 | 0.447 | 0.506 | 0.543 |
| e5 hybrid fp32 | 0.553 | 0.582 | 0.681 |
| e5 semantic int8 | 0.418 | 0.496 | 0.521 |
| e5 hybrid int8 | 0.542 | 0.581 | 0.669 |

By category (nDCG@10, B1 then hybrid fp32):
- thematic 0.433 / 0.363
- negation 0.411 / 0.186
- attribute 0.385 / 0.450
- known-item 1.000 / 1.000
- typo 0.474 / 0.577
- original title, including CJK, 0.913 / 0.917
- sparse title 1.000 / 1.000

Thematic + negation by language (B1 then hybrid): en 0.597 / 0.468, es 0.164 / 0.158, fr 0.389 / 0.267, de 0.187 / 0.196. CJK appears only as original titles. There is no separate natural-language category in the frozen set: natural-language phrasing is spread across thematic and attribute.

**Unexplained (must be investigated before any real-model claim).** On thematic queries real e5 barely beats the hash control: semantic 0.179 vs 0.132, hybrid 0.363 vs 0.359. On known items it is clearly real: 0.945 vs 0.188. The template corpus, Helix's knowledge-document text, or the model itself could explain it.

**Permission isolation with real embeddings.** The delete-hidden oracle gave identical ids and order on 178 of 178 queries for B0, B1, semantic and hybrid, at fp32 and int8 (Kendall τ = 1.0). 0 hidden items leaked.

**Latency and footprint (contended, load 7.9–9.6).**
| Artifact | Threads | RSS loaded | Query p50 / p95 | Batch throughput |
|---|---|---|---|---|
| fp32 | 1 | 798 MiB | 14.4 / 18.3 ms | 11.1 docs/s |
| fp32 | 2 | 798 MiB | 10.0 / 14.2 ms | 22.5 docs/s |
| int8 | 1 | 464 MiB | 8.6 / 10.6 ms | 14.8 docs/s |
| int8 | 2 | 464 MiB | 6.5 / 8.0 ms | 27.8 docs/s |

- Startup to first answer: 1.2–2.0 s, and 6.3 s from a cold disk cache.
- End-to-end search p50 / p95: B1 4.0 / 13.4 ms, hybrid 33.5 / 55.3 ms.
- Index size: 2.35 MB for 620 items. Swap-out stayed at 0 during these runs.
- fp32 vectors do not depend on batch composition. int8 vectors do (cosine 0.994).
- The server loads the model eagerly at start. On-demand load and idle unload are **not implemented** in `server.py`.

**Not run:**
- The bge-small-en-v1.5 comparison: not requested this wave.
- The real-library benchmark: the owner chose NOT_RUN, because no Home database is on the workstation.

## 8. Hardware measurements and governor validation (workstream E)
Workstation: HP EliteDesk, i5-7500T 4c/4t, AVX2 and FMA, no AVX-512 or VNNI, 30.9 GB RAM. Disk was nearly full (11–21 GB free) early in the session and had 89 GB free later.

Load stayed between 6.8 and 12.7 throughout, from other projects' Go builds and tests, Firebase MCP servers, Chrome and desktop apps. None of them was touched. Before the reboot there was real memory pressure: swap-out 256–1301 KiB/s and iowait up to 97%. After the reboot swap-in was 2–29 KiB/s, swap-out 0, and about 22 GB was available.

**Governor, with real embeddings.**
- A playback hold signalled through the runtime held indexing at the next batch decision: 0 embeddings in a 12 s hold, status `held: playback`.
- Indexing resumed 4.1 s after release.
- Not exercised: a hold arriving mid-batch. A batch already in flight (up to 8 documents) is not cancelled.

**Finding.** The live governor on this workstation currently refuses indexing (`reason: load`): load is 9.6 against the low profile's ceiling of 2.0. As the machine is used today, background indexing would almost never run. Benchmark indexing figures bypass this, because the harness pins load to 0. This needs a product decision (a different ceiling, an overnight window, or a dedicated host). It was not changed.

**FFmpeg contention benchmark: NOT_RUN.** Load was above 1.0 at every check. The workstation is waiting up to 8 h for a quiet window (3 consecutive checks below 1.0 with no build or transcode running), and will then run it under 3 minutes on a synthetic test pattern.

**Environmental incident.** At 03:14 local on 2026-12-07 the workstation performed an orderly systemd reboot during the model install. The cause is undetermined, and the journal does not record who started it. No system configuration was changed in response, and no work was lost.

## 9. Soak and recovery (workstream F)
**NOT_RUN.** The concrete plan is in `docs/wave-viii/SOAK_PLAN.md`: host, idle priority, loopback ports, isolated synthetic Home, crash and recovery schedule, evidence and stop conditions. It awaits the owner's final host and resource confirmation.

## 10. Permission isolation verdict
**PASS** for deterministic and real-model paths:
- Delete-hidden oracles for search (B0, B1, semantic, hybrid), similar titles, constellations, curator and Ask.
- Candidate starvation, revocation on the next request or turn, and cache re-resolution.
- The real-embedding oracle on the workstation (178/178).

## 11. Security review (workstream H)
See `docs/wave-viii/SECURITY_REVIEW.md`. Fixed findings:
- **R-1 High.** onnxruntime telemetry egress; `ORT_DISABLE_TELEMETRY` is now forced before import, and an strace egress check is now required. During discovery, 7 telemetry connections left the workstation; only public model data and synthetic strings were loaded at the time.
- **S-1 Medium.** A provider sending huge magnitudes produced NaN vectors.
- **E-1 Medium.** The export file was world-readable and could follow a symlink.
- **E-2 Medium.** The export selected libraries by kind alone, had content ratings, and had no tests.
- **S-2 Low.** Vector indexes from a provider were not validated.
- **S-1b Low.** A non-finite stored score could enter a ranking.

GitNexus was unavailable, so impact analysis was done by targeted call-site search. This is documented as a limitation.

## 12. Visual review (workstream G)
See `docs/wave-viii/VISUAL_REVIEW.md`.
- **Web:** 22 executable screenshots of every intelligence screen at desktop and phone size, each with an axe scan. The first pass found 2 axe defects, 3 constellation drawing and layout defects, and an Ask defect ("under two hours" ignored). All six are fixed. The second pass shows **0 serious or critical axe findings and 0 page errors**.
- **Native:** 17 Robolectric screenshots across phone and tablet. The issues found earlier were fixed in `d7f0d426`.
- **Where the images are:** in the project files (`wave-viii-q/visual/`), not in git.

This is review evidence. **No owner approval is claimed.**

## 13. Metadata export utility (owner request, not executed)
`scripts/export-library-metadata.ts` with `src/services/intel/metadataExport.ts`.
- **How it runs:** at the source Home, against its own database, opened read-only.
- **Library selection:** each library is an explicit `--library` opt-in, and `--list-libraries` shows the candidates.
- **Fields exported:** the allowlist only (title, original title, year, overview, runtime, genres, creator and performer names).
- **Value screening:** salted refs replace database ids, and path, URL, e-mail or token-like values are withheld.
- **File safety:** the directory is created 700 and the file 600, with no overwrite and no symlink.
- **Tests:** 10, with canaries planted in users, sessions, watch history, watchlist, file and artwork paths, federation tokens, a remote catalogue, other/music libraries, episodes, character names, and an unchosen movies library.
- **Not run against any real Home**, pending the owner's confirmation of location and environment.

## 14. Limitations
- All model-quality numbers are synthetic-corpus numbers. Real-library quality is unmeasured.
- Workstation timings are contended figures, not quiet-machine figures.
- The int8 artifact targets a CPU feature this machine lacks.
- `server.py` has no on-demand load or idle unload.
- TV intelligence is deferred.
- Physical device checks were not run this wave.
- An unexplained first-run failure at `:app-tv:packageDebug` in the cloud Android lane passed on two reruns. It is recorded as a transient.

## 15. Checksums, recovery bundle, remote preservation
- **Remote:** `origin/integration/helix-intelligence` was verified equal to local after every push. The tested revision is `131054fe86812d1a302033232f1d7af55284d26d` (tree `f5b2de87dafc7aa29f8012614626ea15209f568b`). The docs-only report commit follows it, and its hash is in the project files' `SHA256SUMS.txt` together with the remote check.
- **Diffs:** baseline `3941243a` to `131054fe` is 133 files changed (+19757 / −56). Wave VIII head `9d81fd03` to `131054fe` is 45 files changed (+6165 / −70).
- **Key file SHA-256 at `131054fe`:**
  - `bench/embed-server/server.py` 7bb0662a751e5a61e68c8cf8f92f219a098b51517e9ae7279abc780899b8a8fa
  - `src/services/intel/metadataExport.ts` 9fb916e1564ace63c5291c07fdd313beda987adfc9a55d98787c688becbb56e1
  - `scripts/export-library-metadata.ts` 269df89aeb92961df56cd014874a13e54103e970765bc5e27c53d9cd03ec5ea3
  - `evidence/intelligence-visual-review.json` 8caeac357d33dc5650f3b9a52e53d48cc24b959519090e31ad1b56832925686d
- **Model (workstation, not in git):** fp32 `onnx/model.onnx` ca456c06b3a9505ddfd9131408916dd79290368331e7d76bb621f1cba6bc8665; int8 `model_qint8_avx512_vnni.onnx` dd476dd0c2514e9b9be83aeb3853fac0763e0bdf4a71645407587d77c48a2d88. The workstation's `data/wave-viii-q/SHA256SUMS` covers 75 evidence and model files and stays local (mode 700).
- **Recovery bundle:** `helix-wave-viii-q.bundle` (git bundle of `integration/helix-intelligence` through the report commit) is in the project files, with its SHA-256 in `SHA256SUMS.txt`. It is not encrypted and holds source only; the owner may wish to age-encrypt it for offsite storage as was done for Wave VII.

## 16. Admission recommendation
- Keep the deterministic discovery (B1), constellations, curator and Ask as the shipping intelligence. They stay off by default and administrator-enabled.
- Do **not** admit multilingual-e5-small for semantic or hybrid ranking. Keep the provider seam and the dual-index machinery.
- Production stays NO_GO.
- Wave VIII is **software-qualified at `131054fe`** (40/40), and I recommend the owner accept that. Physical qualification remains open on three items: the soak, the ffmpeg contention test, and quiet-machine timings.

## 17. Proposed Wave IX scope (HOLD until the owner reviews this report)
1. Diagnose the thematic result (real e5 barely above the hash control) before testing any other model: check the knowledge-document text, the corpus templates, and query and passage formation.
2. Decide the governor policy for a busy host: an overnight window, a load ceiling relative to cores, or a dedicated indexing host.
3. Run the 24 h soak on the confirmed host, plus the ffmpeg contention test in a quiet window.
4. With the owner's confirmation of location, run the metadata export at the source Home and evaluate real-library quality on a 20–30 query owner review.
5. `server.py`: on-demand load and idle unload; consider a non-VNNI int8 build.
6. TV intelligence surfaces.
