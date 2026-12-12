# Wave IX-Q — Administration qualification and closure report

Branch `integration/helix-administration`, repository `Steamedworld/helix`. Development GO. Production NO_GO. Wave X and Wave XI not started.

## 1. Revisions

| Item | Value |
|---|---|
| Authoritative final source revision (all 50 gates, backend, frontend, native, browser run here) | **`b60eee39`** |
| Earlier qualified checkpoints, all preserved as ancestors | 21184df1 (source), 3ca05be8 (gate run), 330ce6c7 (previous remote head) |
| Protected Wave VIII baseline | 05136560 (ancestor, verified) |
| Remote head before this wave's push | 330ce6c7 (verified with `git ls-remote` before work and before push) |
| Commits after `b60eee39` | documentation only (`docs/wave-ix-q/`); the final head is stated in the thread message |

`b60eee39` changes over 330ce6c7: three new test files and two test helpers, one Kotlin Robolectric test file, one small layout change to
`ProductionControl.tsx` (narrow-window stacking) and an overflow check in the visual review script. No backend source changed.

## 2. Software qualification (item 3)

All numbers are from `b60eee39`.

| Check | Result |
|---|---|
| Release check, 50 gates (40 Wave VIII + 10 Wave IX) | **50/50 PASS**, none skipped. The three gates that were NOT_RUN in IX (`native_android_build`, `native_intelligence_parity`, `native_admin_adapter`) now ran and passed in a separately provisioned cloud Android environment |
| Browser qualification | **30/30** |
| Admin Control browser review | passed, 23 screens (12 desktop, 11 phone), 0 serious/critical axe findings, 0 sideways page overflow, dialog on top |
| Backend suite | 126 files, **1880 passed, 1 skipped** (1859 at IX, +14 qualification, +7 governor) |
| Frontend suite | 34 files, **196 passed** |
| Typecheck, lint, production build | pass (inside the release check) |

**The one skipped backend test.** `tests/adminLibrary.test.ts` line 145, `unreadable files are reported as unreadable, never as missing`,
is written `it.skipIf(isRoot)`. A root user can read any file, so a permission denial cannot be produced, and the test skips itself when the
process runs as root (the container runs as root). The same behaviour is covered as root by a seam-based test in the same file. Run as an
ordinary user (`nobody`) the file passes **27/27 with no skip** (re-run at `b60eee39`). Nothing is hidden: it is a skip of a root-only environment.

**Native totals, reconciled.** Two counting methods exist and are not mixed.
Method A (the method used for the Wave VIII figure of 338): JUnit XML tests of `testDebugUnitTest` for the Android modules plus `test` for the
plain-JVM core modules; `qualifyRealHome` tasks are separate and not counted; release variants are not counted (they would double count).

| | Wave VIII-R baseline 05136560 | IX-Q `b60eee39` |
|---|---|---|
| android-common | 3 | 3 |
| cinema-demo (Robolectric) | 137 | 143 (+6 new) |
| cinema-helix | 46 | 51 (+5) |
| core-auth / cast / data / design / network / offline / playback | 20 / 6 / 23 / 10 / 20 / 64 / 26 | 20 / 6 / 32 / 10 / 20 / 64 / 26 (core-data +9) |
| **Total, method A** | **355** | **375** (+20) |

(The 338 quoted for Wave VIII was measured at 131054fe, an earlier revision; baseline 05136560 measured by the same method is 355.)
Not counted: `qualifyRealHome` 13 tests (core-auth 4, core-cast 1, core-offline 3, core-playback 5), which are a separate real-Home lane.

**Pre-existing failure, not a regression.** `:cinema-demo:testReleaseUnitTest` fails 143/143 (137/137 on the baseline) with a
`RuntimeException` at `RoboMonitoringInstrumentation`. I ran the baseline in a separate worktree to confirm: it fails identically at 05136560.
The debug variant of the same tests passes 143/143. This task is not part of any gate. It is an environment/instrumentation fault in the
release variant of the Robolectric setup and is listed as a known limitation; it was not investigated further here.

## 3. Android qualification (item 2)

Environment: separately provisioned cloud container, Linux x86_64, JDK 21.0.13, Gradle 8.14.3, Kotlin 2.0.21, AGP 8.7.3, Android SDK platform 35 and
build-tools 35.0.0 under `/opt/android-sdk`. Nothing was installed on the owner's workstation. Maven Central rate-limited the default host
(HTTP 429), so a local Gradle init script puts a Google-hosted Maven Central mirror first, and the Robolectric runtime jars were fetched from the same
mirror and verified by SHA-1 against Maven Central's published values. This is environment setup, not a change to the repository.

* `cinema-ui`, `cinema-helix`, `app-mobile` compile (first compile of the Wave IX Android code; no errors).
* All native tests and builds ran: see totals above; `assembleDebug` for phone/tablet and TV, `lintDebug`, TV and common unit tests.
* **Admin versus ordinary member**, now proved at three layers: HTTP contract (backend 403 for members on every admin route; existing tests), Kotlin
  API and adapter tests (403 maps to "off", nothing shown, only GET reads), and **six new Robolectric UI tests**: administrator sees the Home health row
  and the summary, a member sees no row and no findings, a member who reaches the screen anyway sees only an explanation, an unreachable Home never reads
  as all clear, a never-checked Home reads as unknown, tablet landscape. A test lists every tappable control on the summary and fails on any
  write-like label (run, acknowledge, snooze, resolve, restore, delete, clear, prune, rebuild, retry, approve, execute, schedule). **The native app
  exposes no maintenance write action.**
* Media3, MediaVault, authentication, offline downloads, federation, progress sync and existing intelligence: the existing native suites for those
  areas all pass unchanged (core-playback 26, core-auth 20, core-offline 64, core-network 20, core-cast 6, cinema-helix intelligence tests, cinema-demo
  intelligence screens).
* **GitNexus CRITICAL findings, reviewed beyond "additive".** `YouScreen`: the change is one conditional row shown only when the Home answers the
  administrator summary with success; a member's 403 becomes `Intel.Off` and the row is absent. Runtime evidence: all existing You-screen renders pass
  and the new admin/member renders show both outcomes. `indexWith`: the governor veto is consulted inside the existing loop and returns the
  baseline untouched when off (the default). Runtime evidence: with the guard off, indexing under heavy scripted pressure is identical to baseline
  (existing and new tests); with it on, it only defers. The final compare against 05136560 reports risk "high", 9 affected processes (new files and symbols dominate).
  Passing tests, not the graph, is the basis for the safety claim; the graph only says where to look.
* **Evidence type: Robolectric (JVM simulation) only.** No emulator and no physical device was used in IX-Q.

Android artifacts (debug builds from the gate run at `b60eee39`, signed with the throw-away debug key; **not for distribution**):

| File | SHA-256 |
|---|---|
| `app-mobile-debug.apk` | `b26fea551aed9f7f5fbbebf8eb84d11f5e58b1ade42188a5bd33962509afa4b7` |
| `app-tv-debug.apk` | `0b27b0540becac0b3cbaf67fb8c3c5d037b612b1f825c3727a8b2573277d4e57` |

These differ from the workstation-built APK that was installed on the Fire tablet; a cloud build is never claimed to be that binary.

## 4. Bounded administration security review (item 4)

Method: read the implementation, then test. New file `tests/adminQualification.test.ts` (14 tests, stable over four consecutive runs, mounts cleaned up)
adds concurrency, real process death and real separate volumes on top of the existing 100+ administration tests.

| Area | Verdict | Evidence |
|---|---|---|
| Administrator authorization | holds | anonymous 401 and member 403 on every admin route; demoted or disabled administrator cannot execute or run a schedule (existing) |
| Findings scope | holds | findings and summary are administrator-only over HTTP; native shows nothing to members |
| Action preview integrity | holds | preview hashed; execution re-previews (TOCTOU) and refuses a changed target or fingerprint as stale; a lease issued after approval makes it stale |
| Approval identity binding | holds | new test: a different session, a different administrator and a tampered token are each refused and nothing runs |
| Approval expiry | holds | preview 15 min, approval 5 min (existing tests, fake clock) |
| Approval replay | holds | a replay returns the recorded result and does not run again, also after a crash (new test) |
| Target substitution | holds | new test: a target changed in storage after the preview is refused as stale, no side effect |
| Concurrent approval consumption | holds | new tests: 20 simultaneous executions of one approval run the action exactly once (effect file shows one write); two approvals for one preview raced run at most once |
| Durable execution intent | holds | intent row (`executing`) is committed in the same transaction that consumes the approval, before any work |
| **Crash after an external side effect, before completion is recorded** | holds | new test with a **real SIGKILL** of a child process: the effect happened, the Home only has `executing`; after restart it is recorded `uncertain` (`interrupted`), the effect is **not repeated**, replay of the approval returns the recorded row, and a second recovery pass changes nothing |
| Scheduled maintenance qualification | holds | only the four read/safe actions are schedulable; destructive and backup create/restore are not; new test snapshots every non-administration table before and after each schedulable action: catalogue, **locked metadata**, playback rows are byte-identical; the retry action only re-queues failed jobs (count unchanged) |
| Backup destination authorization | holds | only approved local directories or attached-drive folders; existing tests plus real-volume tests below |
| Backup encryption | holds | nothing readable (no SQLite header) on the destination; wrong passphrase proves nothing; secrets, key and passphrase never in the archive or ledger (existing) |
| Restore isolation | holds | restore only to a new empty directory; an occupied destination is refused and its files are untouched; the original Home is never written (new tests) |
| Governor activation | holds | see section 6 |

**Defects found in the administration implementation in this wave: none requiring a source change.** The defects found in IX-Q were a layout
problem on narrow screens (fixed) and test-scaffold errors in my own new tests.

**Observations (not defects, disclosed):**
1. Crash recovery of a *published but unrecorded* backup verifies the file checksums, not the manifest MAC, because the MAC needs the passphrase,
   which is not stored. Such a backup is therefore re-recorded as "checksums verified", never as fully verified; `backup.verify` or a rehearsal with the passphrase upgrades it.
2. A running action's in-process lock is per process. Two separate Home processes on one data directory would rely on the database claim; the product
   runs one process per Home, and the database claim was shown atomic.
3. Governor hysteresis is in memory by design (section 6).
4. The scrim z-index change (60 to 90) is global; no ordinary overlay sits between 60 and 90 (Control 70, Entry 80 and the Control overlay 80 are all under the new scrim).
   Verified by reading every z-index in the frontend and by the 30/30 browser qualification (ordinary dialogs, menus, accessibility, keyboard).

## 5. Backup and recovery on actual storage (item 5)

Everything ran in an isolated synthetic Home in a cloud container. Separate "drives" are small RAM-backed file systems mounted by the test
(real separate devices to the kernel: separate device numbers, real ENOSPC, real unmount and remount). **This is not physical-drive evidence.**
The owner's Home database and media library were not accessed. Results from `tests/adminQualification.test.ts`:

| Scenario | Result |
|---|---|
| Attached-drive fixture on a separate device: create, read-back verify, restore to a new folder, integrity check, foreign-key check | pass |
| Restored application startup and administrator sign-in on the restored database | pass (server starts, health 200, login 200) |
| Consistent snapshot with a writer committing pairs of rows throughout | pass: restored database integrity ok, **no torn pair**, rows present |
| Destination removed (unmounted) | pass: preview refused, nothing written |
| A different volume mounted at the same path | pass: refused (identity mismatch), nothing written to it |
| Insufficient space, real: drive filled after approval | pass: run did not complete, nothing published, no staging folder, no backup record |
| Interrupted archive creation, real: child killed while the staging folder exists | pass: staging present and not listed as a backup; after restart the action is `failed`, staging removed, scratch removed, replay not re-run |
| Flipped byte in the archive | pass: verification fails, record marked failed |
| Wrong passphrase | pass: rehearsal does not succeed |
| Edited manifest (incompatible version) | pass: verification fails |
| Restore of a damaged backup | pass: fails and leaves no files behind |
| Restore destination occupied | pass: refused, existing file untouched |
| No backup deletion or pruning exists | pass: no such action in the registry |
| Secrets excluded from unencrypted artifacts | pass (existing 35 backup tests: key, passphrase and sentinel secret never in archive, ledger or logs) |
| Incompatible schema | the compatibility rule (older and same restorable, newer not) and the finding for a newer backup are unit-tested (existing); **an end-to-end restore of a newer-schema backup was not exercised separately in IX-Q** |
| Partial backups never "completed", original media never deleted | staging-then-rename publish and the killed-archive test above; there is no deletion code path for media or backups |

The Seagate drive was not touched. A concrete plan awaits approval: `docs/wave-ix-q/SEAGATE_TEST_PLAN.md`.

## 6. Governor (item 6)

Activated **only** inside throw-away synthetic Homes created by the tests (`tests/adminGovernorQualification.test.ts`, 7 tests, plus the 20 existing).
Default remains OFF in every fresh Home (asserted), activating one Home does not activate another (asserted), and nothing was activated on any real Home.
Pressure readings are scripted; no real machine measurement is claimed.

| Requirement | Result |
|---|---|
| Baseline denial cannot be overridden | pass: playback, conversion, low memory and extreme load stay denied with a perfectly calm layer, with the baseline's own reason |
| Additional pressure vetoes | pass (existing + wiring tests) |
| Release after four calm samples | pass, also mid-batch |
| Missing-metric fallback | pass (existing): baseline only, disclosed, does not count toward release |
| Playback and conversion holds | pass (baseline still wins) |
| Mid-batch | pass: a batch in flight finishes (8 of 20 items embedded), the next batch is refused on pressure, work resumes only after four calm readings |
| Restart | pass: the on/off setting persists in the database; the hold itself is in memory and resets, so a restarted Home re-reads pressure at once and vetoes immediately if pressure persists; if calm, only the baseline applies. By design, no stale hold survives a restart |
| Explicit disablement and rollback | pass: switching off drops the hold immediately; the layer is no longer consulted; indexing equals baseline |
| Administrator-visible explanations | pass: administrators read plain-words status and the reason; ordinary members get 403 |
| Load ceiling not relaxed | pass: a load above the profile ceiling stays refused with the layer on |

No model downloads; E5 stays NOT_ADMITTED; the 24-hour soak stays HOLD; the FFmpeg contention benchmark conditions are unchanged.
Activation on a real Home remains the owner's decision.

## 7. Visual and physical (item 7)

* Control layout on a 390 px browser: the fixed 220 px side column left almost no room. **Fix (layout only, no redesign):** at 720 px or narrower the
  Control shell stacks, the sections become a horizontally scrolling strip with 40 px tall buttons, and padding tightens. Wide layout is unchanged.
  All 11 phone sections and the approval dialog were driven by real clicks, no sideways page scroll, dialog on top, 0 serious/critical axe findings.
  Wide tables still scroll sideways inside their own focusable region, which is intentional.
  GitNexus impact for `ProductionControl` reported CRITICAL (164 dependants by name resolution); the edit is confined to style values and one local hook
  inside the component, with no signature, route or data change.
* Dialog stacking correction: verified in the Control and, through the 30/30 browser qualification and the z-index survey, in ordinary media interfaces.
* Executable owner-review packages: web `pnpm --filter @helix/backend exec tsx tests/browser/adminVisualReview.ts <dir>` (PNGs and `review.json` in
  `/mnt/project-files/wave-ix-q/visual/`); native `adm-*` screenshots from `AdministrationShots` (phone You and summary, member views, tablet landscape).
  Cinema OS design retained.
* **Physical device: NOT_RUN.** No physical device was touched. The plan with priorities and evidence rules is `docs/wave-ix-q/PHYSICAL_TEST_PLAN.md`
  (existing Fire KFRASWI configuration, administrator summary, ordinary-member denial, household switching, sign-out, picture-in-picture, tablet
  landscape, playback and offline regressions). It needs device-specific install authorization and must not overwrite the qualified installation or touch Orbified.

## 8. Preservation (item 8)

Existing Wave IX archive and plain bundle were checksum-verified before any new package was made (`helix-wave-ix-330ce6c7.bundle` OK,
`helix-wave-ix-330ce6c7.tar.age` OK, bundle verifies). Decryption of the existing archive requires the owner's private identity and was not attempted.
The updated archive and its verification status are stated in the thread message (a document cannot contain the checksum of the archive that contains it).
No Drive or Seagate preservation is claimed; only independent owner read-back would support that.

## 9. Remaining operational limitations

* Physical device qualification, real attached-drive backup/restore (Seagate), real-library behaviour, real peers: owner-run, plans provided.
* Release-variant Robolectric tests fail on the baseline and now (pre-existing, not gated).
* Governor activation on a real Home is undecided; 24-hour soak HOLD; FFmpeg contention benchmark needs a quiet machine; E5 NOT_ADMITTED.
* Evidence here is software and simulated-storage evidence from one cloud environment.
* Archives are UNVERIFIED until the owner confirms decryption and copies.

## 10. Admission recommendation

* Software ledger: **PASS** (50/50, browser 30/30, backend 1880+1 skipped explained, frontend 196, native 375 by one counting method).
* Development: **GO**. Supervised physical beta of the administration summary on the existing Fire configuration: **eligible after the owner's
  device-specific authorization and the physical plan**. TV administration deferred.
* Physical and operational ledgers: **NOT_RUN / open**.
* Production: **NO_GO**.
