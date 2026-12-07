# Wave VIII-R: residual qualification and preservation: report

**Status:** Development GO. Wave VIII software ACCEPTED at `131054fe`. Semantic model NOT_ADMITTED. Physical/operational qualification INCOMPLETE. Production NO_GO.

Nothing was merged to master, deployed, or pushed to `integration/helix-intelligence`. All work is on the working branch `claude/project-thread-mnput4`, which descends from the admitted revision. No Wave IX work, no real-library evaluation, no extra model, no default semantic enablement, no soak start.

## Final source revision and qualification
| Item | Result |
|---|---|
| Admitted milestone | `131054fe86812d1a302033232f1d7af55284d26d` (preserved, an ancestor of the candidate) |
| Gated candidate revision | **`6690b594ea420b5512f788b9be5db75e7253e92f`**: all later commits are documentation, evidence and owner packaging only (`git diff 6690b594 HEAD` lists no product code) |
| Release check | **PASS, 40/40 gates, 0 failed** (`docs/wave-viii/evidence/release-check-6690b594.txt`). All 40 gates are preserved; the new regressions were added to existing gates |
| Tests at the candidate | backend 1,544 (was 1,517), frontend 167, browser 30/30, Android gates pass (338 at the admitted revision, plus 6 new adapter tests) |
| Earlier run | an earlier full run at `b7245584` also passed 40/40. That revision differs from the candidate by bench/docs/scripts only |
| Admitted revision | still recoverable: the recovery bundle restores it (tested) |
Results are not combined across revisions: each line above is from one run at one revision.

## 1. Security review (four areas): COMPLETE
Details and the findings table: `SECURITY_REVIEW.md`. 8 defects fixed, 16 regression tests, no unbounded investigation.
- **Theme classifier:** stale assertions were served after an item changed (freshness is now checked on every read); a rebuild could leave a half-written state (now one transaction); the stale scan was an unbounded query (now counted and bounded).
- **Intelligent-collection and relationship evaluation:** an admin rejection of one relation hid unrelated ones, and a "contrast" rejection leaked into "shared theme" (now exact per relation).
- **Administrative review actions:** the review queue was unbounded and read stale rows (now bounded, with an honest "still reading N titles" notice); request bodies were not type-checked (now 400); a review could target a non-intelligence item.
- **Android adapter errors:** a "not found" and a save conflict were misclassified, and cancellation was swallowed (now rethrown and covered by a mutation-checked test).
- **Retained:** the ONNX Runtime telemetry mitigation (`f0675a0a`), re-verified after the server split.
- **Network confinement (defence in depth), existing mechanisms only:** providers are loopback or an approved LAN endpoint through the endpoint guard; the soak harness adds a per-process loopback-only socket check; a private-network provider is a disclosure destination and is recorded as such. Nothing was installed and no firewall was changed. An OS-level egress filter would need your authorization (not done).
- **Metadata export:** now preview, then per-item selection, then an approval digest. Flagged items are excluded by default, library opt-in alone does not mean every item is safe, and owner-only files. It was never run against a real Home.

## 2. Embedding failure diagnosis: PARTIAL, model-dependent steps NOT_RUN
Done in the cloud: the original frozen benchmark, results, negative controls and the failed admission are untouched. A diagnosis harness (`bench/diagnose.ts`, `bench/embed-server/direct_check.py`) separates model quality from integration quality, uses dev and calibration queries only, and has no flag to read held-out. A **fresh independent set** (44 items, 45 queries, four languages, hand-authored, judgments from labels only) was frozen first (`bench/data/fresh.v1.json`, SHA-256 committed), and the revised approach was **pre-registered** in `bench/fresh/evaluate.ts` before any result: structured deterministic predicates for exclusions and attributes, B1 kept as the baseline, the unchanged +0.10 rule with a paired-bootstrap interval, a hashing negative control, and a one-shot run that refuses a second run or a changed set.
**NOT_RUN:** every step that needs the installed e5-small (independent output check, composition and query-form diagnosis, the single fresh evaluation) is waiting for the workstation connection to be approved (`bench/WORKSTATION_RUN.md`). Until it runs, the verdict is unchanged: **e5-small is NOT_ADMITTED; deterministic discovery stays the admitted retrieval path.** No model was downloaded and the acceptance rule was not weakened.

## 3. Model runtime lifecycle: implemented, cloud-tested; real-model measurements NOT_RUN
On-demand load, idle unload that frees memory (supervisor plus worker), bounded queue, hard timeout, clean shutdown, honest loading state, and immediate lexical fallback. 503 and 429 never trip the breaker. Details, bounds and the 600 MB and quantization notes: `MODEL_LIFECYCLE_AND_GOVERNOR.md`. Measured with a fake worker only: mechanics proven, nothing claimed about e5-small load time or memory. The fp32 model does not meet the 600 MB budget, and the int8 file needs AVX-512 VNNI (absent), so it is not admitted. A hardware-compatible quantization is recommended but needs your approval; none was downloaded.

## 4. Resource governor
Default stays conservative and was not raised. New memory-safety hold under every policy. A hold arriving mid-batch lets that one batch finish and starts no further batch: **bounded completion, not active cancellation**. The window never overrides load, memory or playback. On this shared workstation the load average (7 to 12) means `low` indexes almost never; a CPU-pressure signal is the recommended direction, but it is not implemented and needs a measurement on the workstation. The FFmpeg contention benchmark is NOT_RUN (needs load < 1.0). Max in-flight batch time on the real model: NOT_RUN.

## 5. 24-hour soak: harness PREPARED, soak HOLD
Never launched. `SOAK_HARNESS.md` has the verified enforcement table, the exact procedure and what was and was not exercised. CPU and priority are kernel-enforced; memory and disk are watchdog-supervised unless the workstation delegates the memory controller. A compressed-clock shakeout (not a soak) passed. The soak refuses to start without your written authorisation window.

## 6. Owner review package
`/mnt/project-files/wave-viii-r/owner-review/`: runnable (`bash scripts/owner-review.sh`), 32 new Chromium captures covering every requested screen, plus the existing 22 web and 17 native captures. Chromium, Robolectric and physical-device evidence are kept separate: **there is no physical-device evidence for these screens**. No owner visual approval is claimed.

## 7. Preservation
The package builder `scripts/preserve-wave-viii-r.sh` is built and tested: a full-history Git bundle (verified and restored in a fresh clone, containing the admitted revision), revision and ancestry records, qualification report and evidence, release-gate output, benchmark data, security and visual materials, and an age-encrypted `tar.zst` with a manifest. Wrong-key and tampered-archive tests both fail as they should; the test used a throwaway key that was discarded. **The real archive has not been created**: it needs your age **public** recipient (the key you used for Wave VII, or a new one). No key, credential or library export is included. No Drive or Seagate copy is claimed; neither exists until you copy the archive and confirm a read-back checksum.

## 8. Remaining physical and operational limitations
Real-model quality and lifecycle measurements (workstation approval pending); the fresh evaluation; the soak (your window); FFmpeg contention and quiet-machine timings (load < 1.0); the offsite copies; physical phone, tablet and TV evidence; a Fire beta pending its four device checks; the real-library evaluation (NOT_RUN by your decision); TV intelligence (deferred); OS-level egress confinement (needs authorization).
