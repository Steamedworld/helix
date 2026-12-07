# Wave VIII-R: residual qualification and preservation: report

**Status:** Development GO. Wave VIII software ACCEPTED at `131054fe`. Semantic model NOT_ADMITTED. Physical/operational qualification INCOMPLETE. Production NO_GO.

Workstation figures, the fresh evaluation and the evidence hashes are in `WAVE_VIII_R_WORKSTATION_RESULTS.md`.

Nothing was merged to master or deployed. **Correction:** an earlier version of this report said nothing had been pushed to `integration/helix-intelligence`. That was true when written; afterwards, under the standing non-force fast-forward authorization, the documentation head `c2531dac` (which contains source revision `d8e0b41c`) was pushed there and the remote revision verified. The work was done on `claude/project-thread-mnput4`, which descends from the admitted revision. No Wave IX work, no real-library evaluation, no extra model, no default semantic enablement, no soak start.

## Final source revision and qualification
| Item | Result |
|---|---|
| Admitted milestone | `131054fe86812d1a302033232f1d7af55284d26d` (preserved, an ancestor of the candidate) |
| Final source revision (gated) | **`d8e0b41c2c12b96894efd8d30ff1f8cb3ffa2aa0`**. Commits after it are documentation and evidence only |
| Release check | **PASS, 40/40 gates, 0 failed**, run at exactly this revision (`evidence/release-check-d8e0b41c.txt`). All 40 gates are preserved; new regressions were added to existing gates |
| Tests at the candidate | backend 1,545 (was 1,517), frontend 167, browser 30/30, Android gates pass (338 at the admitted revision, plus 6 new adapter tests) |
| History | runs at `b7245584` and `6690b594` also passed 40/40; the last source change (the Ask decade fix, section 2) required this third run. Results are not combined across revisions |
| Admitted revision | still recoverable: the recovery bundle restores it (tested) |

## 1. Security review (four areas): COMPLETE
Details and the findings table: `SECURITY_REVIEW.md`. 8 defects fixed, 16 regression tests, no unbounded investigation.
- **Theme classifier:** stale assertions were served after an item changed (freshness is now checked on every read); a rebuild could leave a half-written state (now one transaction); the stale scan was an unbounded query (now counted and bounded).
- **Intelligent-collection and relationship evaluation:** an admin rejection of one relation hid unrelated ones, and a "contrast" rejection leaked into "shared theme" (now exact per relation).
- **Administrative review actions:** the review queue was unbounded and read stale rows (now bounded, with an honest "still reading N titles" notice); request bodies were not type-checked (now 400); a review could target a non-intelligence item.
- **Android adapter errors:** a "not found" and a save conflict were misclassified, and cancellation was swallowed (now rethrown and covered by a mutation-checked test).
- **Retained:** the ONNX Runtime telemetry mitigation (`f0675a0a`), re-verified after the server split.
- **Network confinement (defence in depth), existing mechanisms only:** providers are loopback or an approved LAN endpoint through the endpoint guard; the soak harness adds a per-process loopback-only socket check; a private-network provider is a disclosure destination and is recorded as such. Nothing was installed and no firewall was changed. An OS-level egress filter would need your authorization (not done).
- **Metadata export:** now preview, then per-item selection, then an approval digest. Flagged items are excluded by default, library opt-in alone does not mean every item is safe, and owner-only files. It was never run against a real Home.

## 2. Embedding failure diagnosis: COMPLETE (run on the workstation with the installed model)
The original frozen benchmark, results, negative controls and failed admission are untouched; only dev and calibration queries were used for diagnosis; the held-out split was never scored. Full numbers: `WAVE_VIII_R_WORKSTATION_RESULTS.md`.
- **Model vs integration:** the model's output is correct and the Helix path reproduces it (direct ONNX, Helix provider and server agree to cosine 0.99999994; no truncation; 8/8 sanity probes; 0 non-loopback connections). The failure is **model quality for this task**, not an integration bug.
- **Why it fails:** vectors cannot enforce negation (the negated query still prefers the excluded genre), theme separation on this synthetic corpus is nearly absent (gap 0.004), and the shipped document form, which includes credits and cast, hurts e5 (thematic 0.194, below the lexical baseline). Overview-led documents help (best 0.470).
- **Fresh independent evaluation (run once, final):** the deterministic planner with structured predicates (R2a) beats B1 by +0.188 (CI 0.099 to 0.280) on thematic and negation queries with no model at all. The fusion with e5 (R2b) gains +0.402. **But the hash negative control also passed the pre-registered rule (+0.271)**, because I fused the control with R2a, which passes alone. The evaluation therefore cannot attribute the gain to the model, and I report that as a flaw in my own design rather than as admission evidence.
- **Verdict:** e5-small stays **NOT_ADMITTED** for semantic and hybrid retrieval; deterministic discovery stays the admitted path; the acceptance rule was not weakened; no model was downloaded. If you want to pursue a model again, the evidence supports one narrow, pre-registered re-test on a second fresh set: structured predicates, overview-led documents, and a control that must lose to R2b by a paired interval above zero.
- **New finding for you to decide:** the deterministic planner (Ask) is much better than the shipped search box on paraphrased questions. Routing natural-language search through the planner would be a model-free improvement, but it is a product change I did not make.
- **Defect found and fixed:** the fresh evaluation scored every decade query 0.000, which exposed a real bug: Ask Helix ignored decades ("films from the 1990s" became an empty plan because a regex group shifted every index). Fixed, with a regression test; this is why the final gate was re-run.

## 3. Model runtime lifecycle: implemented, cloud-tested; real-model measurements NOT_RUN
On-demand load, idle unload that frees memory (supervisor plus worker), bounded queue, hard timeout, clean shutdown, honest loading state, and immediate lexical fallback. 503 and 429 never trip the breaker. Details, bounds and the 600 MB and quantization notes: `MODEL_LIFECYCLE_AND_GOVERNOR.md`. Mechanics were proven with a fake worker and then **measured with the real model**: first request answered 503 in 20 ms, ready after 2.8 s, a batch of 8 short documents 0.66 to 0.73 s, a query 15 to 18 ms, idle unload after 20.4 s. Memory (supervisor plus worker): 19.5 MiB unloaded, 816 MiB ready, 20.3 MiB after unload (it really returns). Clean SIGTERM, 0 non-loopback connections. The fp32 model does **not** meet the 600 MB budget (measured 816 to 844 MiB for the model server alone), and the int8 file needs AVX-512 VNNI (absent), so it is not admitted. A hardware-compatible quantization is recommended but needs your approval; none was downloaded.

## 4. Resource governor
Default stays conservative and was not raised. New memory-safety hold under every policy. A hold arriving mid-batch lets that one batch finish and starts no further batch: **bounded completion, not active cancellation**. The window never overrides load, memory or playback. Measured on the workstation over 10 minutes: load average median 4.9 (max 10.9), while CPU pressure stayed modest (median 9%, `full` 0%) and memory plentiful (15 to 21 GiB). The `low` ceiling would almost never allow indexing, so a CPU-pressure signal is the recommended direction; it is not implemented. Observed in-flight batch time on the real model: 0.66 to 0.73 s for 8 short documents (the bound stays the 30 s request timeout). The FFmpeg contention benchmark is NOT_RUN (load never below 1.0).

## 5. 24-hour soak: harness PREPARED, soak HOLD
Never launched. `SOAK_HARNESS.md` has the verified enforcement table, the exact procedure and what was and was not exercised. CPU and priority are kernel-enforced; memory and disk are watchdog-supervised unless the workstation delegates the memory controller. A compressed-clock shakeout (not a soak) passed. The soak refuses to start without your written authorisation window.

## 6. Owner review package
`/mnt/project-files/wave-viii-r/owner-review/`: runnable (`bash scripts/owner-review.sh`), 32 new Chromium captures covering every requested screen, plus the existing 22 web and 17 native captures. Chromium, Robolectric and physical-device evidence are kept separate: **there is no physical-device evidence for these screens**. No owner visual approval is claimed.

## 7. Preservation
The package builder `scripts/preserve-wave-viii-r.sh` is built and tested: a full-history Git bundle (verified and restored in a fresh clone, containing the admitted revision), revision and ancestry records, qualification report and evidence, release-gate output, benchmark data, security and visual materials, and an age-encrypted `tar.zst` with a manifest. Wrong-key and tampered-archive tests both fail as they should; the test used a throwaway key that was discarded. **The real archive has not been created**: it needs your age **public** recipient (the key you used for Wave VII, or a new one). No key, credential or library export is included. No Drive or Seagate copy is claimed; neither exists until you copy the archive and confirm a read-back checksum.

## 8. Remaining physical and operational limitations
The soak (your window); FFmpeg contention and quiet-machine timings (load never below 1.0); combined Helix-plus-model-server memory in one run; the offsite copies and the real encrypted archive (needs your age public recipient); physical phone, tablet and TV evidence; a Fire beta pending its four device checks; the real-library evaluation (NOT_RUN by your decision); TV intelligence (deferred); OS-level egress confinement (needs authorization); a CPU-pressure governor signal and routing search through the planner (product decisions, not made).
