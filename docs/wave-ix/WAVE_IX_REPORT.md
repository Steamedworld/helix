# Wave IX report: Intelligent Administration and Automation

Branch `integration/helix-administration` (from `integration/helix-intelligence`; ancestry of `05136560` and `a89f73f8` verified). Development: GO. Production: **NO_GO**. Nothing was merged to master, deployed or started for Wave X. No real Home database, Phoenix or Z8 was touched. No model was installed or downloaded, pressure-aware indexing was not activated, the 24-hour soak was not started, nothing was distributed.

## 1. Authoritative candidate

| Item | Value |
|---|---|
| Qualified source revision | `21184df1` (all source and test changes) |
| Gated head | `3ca05be8` (adds only evidence documents to `21184df1`) |
| Commits | `fbfd8664` IX-A, `9d83f24b` IX-B, `470311ca` prerequisites, `ff086fd1` IX-C, `dbffe3c4` IX-D, `18e66660` IX-E, `df35bdbb` IX-F, `aaa685d6` Control UI, `91158f68` native summary, `90df4eb2` gates, `21184df1` dialog fix and browser gate, `3ca05be8` evidence |
| Wave VIII baseline | source `05136560`, docs `a89f73f8` (unchanged on its branch) |
| Diff vs baseline | 96 files, +11001 / -23 lines |

## 2. Gate results (release check at `3ca05be8`)

50 gates: **47 passed, 3 NOT_RUN, 0 failed.** The 40 Wave VIII gates are all still present and unchanged. Ten Wave IX gates were added:
`admin_probes_findings`, `admin_action_authorization`, `admin_storage_backup_safety`, `admin_scheduled_maintenance`, `admin_governor_veto_only`, `admin_intelligence_independence`, `admin_native_wire_fixture`, `native_admin_summary_parity`, `admin_control_browser_review`, `native_admin_adapter`.

**NOT_RUN (no Android SDK in this environment, deliberately none on the workstation): `native_android_build`, `native_intelligence_parity`, `native_admin_adapter`.** They are not passed. Android modules (`cinema-ui`, `cinema-helix`, `app-mobile`) were written but **never compiled here**; the Kotlin that is plain JVM (`core-data`) was compiled and tested. The earlier Wave VIII Android result (338 tests, qualified at `05136560`) is not re-established for this revision.

| Suite | Result |
|---|---|
| Backend | 124 files, 1859 passed, 1 skipped (Wave VIII: 1611) |
| Frontend | 34 files, 196 passed (Wave VIII: 174) |
| Browser qualification | 30/30 (same as Wave VIII) |
| Control visual review | 23 screens (desktop and phone), 0 serious or critical accessibility findings, 0 page errors, dialog on top |
| Kotlin `core-data` (JVM) | all pass, including 8 new Wave IX tests |
| Typecheck, lint, build | pass |

## 3. Verdicts

**Administrator authorization: PASS (software, simulated).** Every admin route is administrator-only (403 for members, 401 anonymous). Preview integrity, single-use approvals bound to administrator/action/preview/target, expiry, stale-approval rejection (target changed after preview), replay protection, idempotent execution, typed confirmation for destructive actions, intent-before-work, verification-gated success and crash recovery without re-running are each covered (`adminActions.test.ts`).

**Backup and restore: PASS (software, synthetic data).** Approved-destination-only, identity-bound, missing or swapped volume refused, passphrase never stored, authenticated encryption and manifest MAC, "checksums OK" distinguished from "restore tested", restore only into a new empty folder, no pruning. **No real drive, real library or real backup was exercised.**

**Maintenance safety: PASS (software).** Nothing is scheduled by default; only non-destructive actions are schedulable; windows, budgets, qualification hash, atomic slot claim, suspension after three non-successes, switch-off without approval; deferred during playback and conversion. Identical findings for identical facts with intelligence enabled or disabled (`adminIntelligenceParity.test.ts`).

**Governor: implemented and tested, NOT activated.** Veto-only, default OFF, cannot allow what the baseline denies, release after four permissive observations, existing thresholds unchanged, missing required CPU signals fall back to the baseline. The approved activation policy is unchanged; enabling it is an owner decision.

**Native parity: web and phone/tablet share one wire contract.** The Home's real output is pinned in `docs/wave-ix/fixtures/health-v1.json` (backend test), decoded by Kotlin tests, and the phone's wording is compared with the web console's source text. Phone and tablet are read-only (two GET calls); all writes are web-only. TV is deferred. Compose screen and adapter compile and run: NOT_RUN.

## 4. What the owner can review

* Helix Control sections: Overview, Attention, Libraries, Storage, Playback, Devices, Trusted Homes, Protection, Maintenance, Intelligence, Activity. Unknown or unfinished checks are shown as unknown or last known, never as healthy.
* Visual package: `/mnt/project-files/wave-ix/visual/` (24 PNGs at 2x plus `review.json`). Synthetic data only.

## 5. Findings and disclosures

* **Defect found by the visual review and fixed:** the approval dialog rendered under the Control layer (scrim stacking 60 below Control 80), so it was invisible. jsdom tests cannot see this. Scrim stacking is now 90 (a global style change; the toast stays above). `admin_control_browser_review` fails if a dialog is covered.
* **Determinism fix:** findings with equal urgency and time were ordered by a random id; the tie-break is now rule and subject.
* **Existing code edited (additive), GitNexus impact:** `indexWith` in the intelligence runtime applies the guard (CRITICAL: 11 callers, 6 flows); `IntelStatus` and governor `Reason` unions gained `pressure` (HIGH, type-only); `HelixApi` (MEDIUM), `PhoneRoute` (MEDIUM), `YouScreen` (CRITICAL by transitive count; one conditional row added), `CinemaSource` and `HelixCinemaSource` (UNKNOWN: default getter added, so no implementer breaks). The regression comparison against `05136560` reports risk "critical" because 370 symbols changed, almost all new; there are 23 deleted lines in total.
* **Known limits:** Helix Control on a 390 px browser window keeps its fixed 220 px sidebar and is cramped (the layout predates Wave IX); the console is intended for a desktop browser. The probes and rules were exercised on synthetic data only.
* The release check rewrites the timestamp in `docs/wave-iv/evidence/native-compat-matrix.json` as a side effect; it was reverted each time and is not part of this change.

## 6. Not done and needs the owner

* Physical and operational qualification: a real library on a real drive, real backup destinations and a real restore rehearsal, behaviour on a real network with real peers, quiet-machine timings, the 24-hour soak (on hold), FFmpeg contention (NOT_RUN), physical devices.
* Android compile and test of the three Android modules (needs an environment with the SDK).
* Owner decision on activating the governor pressure guard.
* Aravien cultural integration is out of scope (nothing Aravien-specific exists in Helix).

## 7. Recovery and production

The recovery bundle for the final head is built after this report is committed; its checksum is recorded in the thread. Archive copies are unverified until the owner reads back a checksum. **Production recommendation: NO_GO.** Development GO continues.
