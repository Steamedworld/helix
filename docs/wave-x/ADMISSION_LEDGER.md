# Helix and Aravien — authoritative admission ledger

Single source of truth for revisions, qualification, security findings, owner decisions, preservation and admission. Created 2026-12-17 under the owner's consolidation directive; maintained by the Wave X thread. Evidence types are never merged: software gates, physical device results, operational results and owner decisions are recorded separately. **Nothing counts as passed unless it ran on the named revision.** Production is NO_GO everywhere.

## 1. Admission summary
| Scope | Development | Supervised beta | Staging | Production |
|---|---|---|---|---|
| Helix server + web + phone/tablet (Wave X line) | **GO** @ gated source in §2 | not yet: needs device authorization and the physical matrix | not yet: needs isolated environment authorization | **NO_GO** |
| Helix TV | GO (software) | NOT_ADMITTED (no TV hardware tests) | — | NO_GO |
| Helix cultural bridge (Wave XI) | GO for synthetic interop (XI-A through XI-G, software-qualified at 43a12ce7) | — | — | NO_GO (real content and publication disabled) |
| Aravien Studio cultural publication | GO (synthetic, frozen contract) | — | — | NO_GO (licensing, key custody, dependency security) |
| Combined convergence candidate (`integration/helix-convergence` @ 4d609444, 63/63) | **GO (synthetic dev)** — software only | not yet: physical matrix pending authorization, to run on the convergence artifacts | not yet | **NO_GO** |

## 2. Repository and artifact revisions
### Helix (`Steamedworld/helix`)
| Line | Branch | Gated source | Head | Gates | Notes |
|---|---|---|---|---|---|
| Wave IX-Q (accepted) | `integration/helix-administration` | b60eee39 | 6c7694d1 | 50/50, browser 30/30 | unchanged since; baseline for X and XI |
| **Wave X** | `integration/helix-release-preparation` | **80d23edf** (55/55; previous baseline 49ecad8d, 54/54, accepted by owner) | edfff4e7 pushed earlier; later heads recorded in §8 | 55/55, browser 30/30 | setup token included |
| Wave XI | `integration/helix-cultural-bridge` | **43a12ce7** (XI-C..G complete; 58/58 = 54 + 4 cultural gates, first run). Earlier: XI-A b7255a66 (52/52), XI-B cf7c7fc9 (54/54) | docs head 129fd435, pushed non-force and remote-verified | browser 30/30, backend 2007 (+8 skipped), frontend 213, member cultural browser review 14 screens 0 findings; Layer 2 conformance passed against hash-pinned frozen fixtures | synthetic only; adds migration 0040 (Wave X has none beyond 0037: no collision, but numbers 0038–0040 must be checked at convergence); report /mnt/project-files/wave-xi/WAVE_XI_CG_REPORT.md; bundle sha256 39ef86c3…8b4b |
| **Convergence** | `integration/helix-convergence` (from Wave X 80d23edf + Wave XI 129fd435; both source branches untouched) | **4d609444** | pushed non-force | union of all gates: **63/63 PASS in a single run** with the preserved hash-pinned fixtures (run on tree 4a7e70f0 = source 4d609444 plus docs-only commits); the first run without fixtures was 62 PASS + 1 NOT_RUN; browser 30/30 | see §3 |
### Aravien Studio (`Steamedworld/aravien-studio`)
Aravien governance FORMALLY CLOSED by the owner 2026-12-18 (campaign not to be reopened; staging check PASS; development interoperability ACCEPTED). Producer-thread record: PRs #18, #16 and #17 merged, each at its owner-authorized exact head; **Aravien Studio master b3783080c3e96984e7e602e0649f9d5550311863**; temporary branches deleted by the owner; live authoritative check AUTHORIZED_WITH_EXCEPTIONS (authoritative=true); `feature/cultural-package-v1` authorized until 2027-01-11; renewal review 2027-01-04; phase-37 / PR #13 remains an unresolved legacy exception, untouched; platform protection **NOT VERIFIED** (master not protected on GitHub Free); frozen contract 50428f0 unchanged; nine recovery bundles verified; `dependency-audit` and `lint` remain accepted development-only FAIL exceptions. Production publication NO_GO. Authoritative detail: end of `aravien-cultural-package/RELEASE_BLOCKING_LEDGER.md`. Earlier: feature checkpoint 0572ad9.
### Convergence artifacts (built from 4d609444; development builds, not for distribution)
Server tarball `helix-server-4d609444.tar.gz` sha256 dc33fa7de45ac52b3a27f74235e8b57f42cd7027aeaeede56b38d6cf66375329. APKs: mobile debug e86b2ab7…8450, mobile release-unsigned d43388f2…d3556, TV debug da3ad704…4c35, TV release-unsigned f53eb4ae…95ac; qualification (`.xqual`) mobile 13f579f8…3bf3, TV 234d1f3b…1fa2. Manifest, checksums and gate log: `/mnt/project-files/convergence/evidence-4d609444/`. **All physical and operational tests run on these artifacts, not on the Wave X ones below.**

### Artifacts (Wave X, built from 80d23edf; development builds, not for distribution)
Server tarball `helix-server-80d23edf.tar.gz` sha256 372455b09688b39555adf90d55fc91ea9a9a206f2d2f5da8c526b31a13697eb4. APKs (sha256), unchanged from 49ecad8d because no Android source changed: mobile debug 844bc483…c8db, mobile release-unsigned 389d37c5…ced0, TV debug 1d95ee3a…75b7, TV release-unsigned 0d874385…5f74; qualification builds (`.xqual`) mobile 7a3cae92…c861, TV bc1bd5b6…5e99b. Manifest, checksums, gate log: `/mnt/project-files/wave-x/evidence-80d23edf/`. Device tests use these artifacts and no others. The earlier `evidence/` folder (49ecad8d) is superseded for the server tarball only.
Earlier preservation: Wave VII, VIII-R, IX-Q age archives and bundles (see §6).

## 3. Software qualification
| Revision | Result | Evidence |
|---|---|---|
| b60eee39 | 50/50, browser 30/30, backend 1880 (+1 root-only skip passes as unprivileged user), frontend 196, native 375 | wave-ix-q report |
| 49ecad8d | 54/54, browser 30/30; backend 1903 (+1 skip, 27/27 as unprivileged user), frontend 196 | wave-x report |
| **4d609444 (convergence), single-run result** | **63/63 PASS** (log `convergence/evidence-4d609444/release-gates-4d609444-with-fixtures.txt`), `cultural_contract_conformance` run against the preserved fixture tree (`wave-xi/fixtures-50428f0`, tree digest 6e38943c…09a1, 631 files). This supersedes the split result below. | |
| 4d609444 (convergence), first run | Union release check: 62 gates PASS, 1 NOT_RUN (`cultural_contract_conformance`: the frozen Aravien fixtures are not available in the gate environment, so the gate itself reports NOT_RUN, never PASS). The same suite was run on the same revision by the Wave XI thread against its hash-pinned local copy of the 50428f0 fixtures: **7/7 pass**, with the other cultural suites 134/134, native cultural 48/48, member browser review 14 screens 0 findings. Recorded as: gate PASS in a separate environment on the identical revision; not a single-run 63/63. Merge: one conflict (quick-mode gate list); migrations 0038–0040 only from XI | `convergence/evidence-4d609444/release-gates-4d609444.txt` |
| 80d23edf (setup token) | **55/55**, browser 30/30. History disclosed: the first gate run at f1dd7573 failed browser_qualification 22/23 because the harness's in-process frontend build flips NODE_ENV to production and test setup (correctly) needed the token; helper fixed, no product code; then 55/55 | `evidence-80d23edf/release-gates-80d23edf.txt` |
Wave XI qualification does not count for the combined candidate. Known cross-branch items: migration numbering; the 4 Wave XI gates join the union (63 gates in total); Wave XI’s browser review and the Wave X setup-token test helper must coexist; Wave XI moved the `adminFederation` test clock to 2030; Wave X clears the harness session instead (same wall-clock defect). Convergence must reconcile the two.

### Wave XI evidence transferred (handoff verified 2026-12-17; Wave XI development closed)
Source: `/mnt/project-files/wave-xi/WAVE_XI_HANDOFF_TO_LEDGER.md`. Stage history: XI-A b7255a66 52/52, XI-B cf7c7fc9 54/54, XI-C..G 43a12ce7 58/58 (provenance only; they do not qualify the combined candidate). Cultural gates on the combined revision 4d609444 (clean detached clone, fixtures hash-pinned to aravien-studio 50428f0, verified against PINNED_FIXTURE_HASHES): Layer 2 conformance 7/7; culturalContract 66 + culturalBridge 29; culturalIdentity 14; culturalExperience 15; culturalAssurance 3; native HelixIntelligence 23 + IntelligenceApi 11 + HelixCultural 8 + CulturalApi 6; member browser review 14 screens, 0 findings, 0 off-Home requests. Evidence files and hashes: reports `WAVE_XI_AB_REPORT.md` (e4032af5…442e), `WAVE_XI_CG_REPORT.md` (2168f281…99ea), `THREAT_MODEL_XI_CF.md` (0c770df4…bda), logs under `wave-xi/evidence/`, screens `wave-xi/visual-xi-cf/`, oracle run `wave-xi/oracle/` (59 cases, 0 discrepancies), bundles 129fd435 (39ef86c3…8b4b) and 5970e30b (d19937a9…2064). Fixture copy tree digest 6e38943c…09a1; the copy is being preserved in the project files so Layer 2 can be re-run after the Wave XI container is reclaimed.
Wave XI owner-dependent items (all keep production NO_GO): X-1 licence for any non-synthetic cultural data, production keys, custody, production profile; X-2 identifier namespace approval (none approved); X-3 approval of member presentation wording for cultural screens; X-4 whether cultural data may ever feed scores (today none); X-5 physical capture of the Android cultural screens (compiled and unit-tested only).

## 4. Outstanding qualification (all owned by Wave X unless marked)
Full register with procedures: `OUTSTANDING_OBLIGATIONS.md`. Summary: **physical** phone/tablet matrix (Fire KFRASWI first; Lenovo and Samsung when availability is confirmed), Android TV, release-build and offline device checks; **operational** external-drive backup/restore, multi-Home TLS/federation/DR rehearsal, 24-hour soak (HOLD), FFmpeg contention (quiet machine only), real-Home upgrade rehearsal on a copy (not requested). All NOT_RUN at this ledger date.

## 5. Security findings and blockers
| ID | Finding | Status |
|---|---|---|
| D-5 | First-run setup unauthenticated | **Fixed and qualified** at 80d23edf (token required in production, one use, throttled, never logged; proven on the packaged artifact in production mode; 55/55) |
| X-1 | Server tarball shipped compiled benchmarks, qualification scripts, tests and the real-library export tool | Fixed in 49ecad8d |
| X-2 | Pre-upgrade backups unencrypted, never pruned | Accepted development risk; operators copy them into the encrypted backup (D-11) |
| X-3 | Server does not serve the web build; no deployment tooling | Open: deployment rehearsal produces the proxy/service configuration |
| X-4 | GitNexus impact/detect-changes unavailable in cloud sessions | Disclosed each wave; blast radius assessed by reading callers |
| W-VIII | E5 model NOT_ADMITTED; campaign closed; deterministic intelligence accepted; governor veto-only, default OFF | Closed (owner 2026-12-17) |
| A-L1…L6 | Aravien licensing (content licence, third-party ids, descriptions/artwork, public-domain standard, takedown process, attribution) | OPEN, owner/counsel; block Aravien production |
| A-O1…O8, K1 | Key custody, publication authority, expiry ≤ 90 days, revocation ledger scaling, publication UI | OPEN/HOLD; no production key exists anywhere |
| A-DEP | Aravien dependency audit: 59 advisories, 10 in the production graph | OPEN; blocks any Aravien deployment |
| A-GOV | Aravien master not platform-protected (GitHub Free); owner-process governance; phase-37/PR #13 legacy exception | Reported as unverified; nothing weakened |
Helix dependency audit: not yet run on the Helix tree in this wave; scheduled as part of the convergence security review.

## 6. Preservation and recovery
Verified by Claude (read-back in-session): git bundles listed in the project folders (`git bundle verify`), manifests and checksums. **Owner-reported only, not verified by Claude:** decryption and Drive/Seagate copies for the Wave VII and Wave VIII-R archives. **Unverified:** decryption of the Wave IX-Q archive (needs the owner's `--verify` run); no Drive/Seagate claim exists for Wave IX-Q or Wave X. Wave X has no age archive yet: build one (owner recipient) at convergence.

## 7. Owner decisions on record (selected, dated)
2026-12-13 Wave IX-Q accepted; Wave X directive; XI-A/B authorized. 2026-12-13 22:01Z push of the Wave X branch authorized. 2026-12-17 consolidation directive: Wave VIII closed (E5 closed; governor veto-only, default OFF); Wave IX accepted at b60eee39 with physical/operational transferred to Wave X; Studio is the initial signed cultural package producer on synthetic content (static architecture); setup token implement and qualify; XI-A/B accepted, XI-C..G continue; Aravien PR merge order #18, #16, #17 with per-merge authorization; GitHub Free owner-process governance; no new waves. Earlier decisions: see project memory index.
Escalation list (owner only): device/host/drive authorization, signing keys, legal/licensing, merges, deployment.

## 8. Change log
2026-12-18 owner formally closed Aravien governance and accepted the 63/63 single-run convergence qualification as the **authoritative software baseline**; EliteDesk migration takes precedence over Helix qualification; no SDK/Java/Caddy/nginx installs; old Helix checkout and port 8443 untouched. 2026-12-18 Aravien governance closeout recorded (master b3783080). 2026-12-17 single-run 63/63 on the convergence candidate with preserved fixtures. 2026-12-17 workstation preflight (read-only): load 3–6, no competing preservation jobs seen; Fire KFRASWI and Lenovo TB125FU visible to adb, no Samsung; Seagate Backup Plus present (not opened); no Java/Caddy/nginx; port 8443 in use; root disk 95% full. 2026-12-17 convergence candidate 4d609444 built and gated (62 PASS + 1 NOT_RUN in-environment, conformance passed separately). 2026-12-17 Wave XI C–G software-qualified at 43a12ce7 recorded (58/58). 2026-12-17 ledger created. 2026-12-17 setup token qualified at 80d23edf (55/55). Wave XI status folded in from its thread (5970e30b). Aravien PR #18 merged by owner authorization (master c7a605b).


## 2026-12-18 Lenovo TB125FU partial qualification and offline-continuity correction
- Lenovo (HA1V2YWD) against original candidate 4d609444: 12 PASS, 2 FAIL (C10, C11), accepted by the owner as PARTIAL, not fully qualified. C10/C11 release-blocking. Evidence preserved read-only on the workstation (devices/HA1V2YWD/evidence-preserved-20261218/, 59 files); original artifacts and checksums unchanged.
- Diagnostics corrected the first report: the earlier "offline" tests kept pooled connections alive, so they were not offline, and the C11 "never synced" claim was unproven. Reproduced finding: queued offline progress was not sent when the Home revision had moved (entry base 21, Home 22 from this device's own earlier write); the client decided NeedsChoice without trying the write, and the queue drained only at sign-in.
- Correction 5d545ae7: the client offers the write with the revision it saw and the Home arbitrates (same writer accepted, other device answers 409 and stays a viewer choice; deliberate restarts still need a choice). A default-network callback now syncs on reconnect. Regression tests (OfflineSyncSameWriterTest) fail on the original and pass on the fix.
- 5d545ae7: all 63 release gates PASS (browser 30/30); artifacts in /mnt/project-files/convergence/evidence-5d545ae7/ (server sha 31e63e7b...551e; xqual debug mobile 04810922...d6ef, TV 585118b1...633d). Lenovo full matrix on 5d545ae7: NOT_RUN (needs the new APK on the workstation and an owner-authorized update path). Fire: diagnostic only until rerun.
- Open: framework logs key presses in logcat on this build (credential typing visible in debug builds); to review.


## 2026-12-19 Successor candidate 3126c74c (owner accepted 5d545ae7 as the offline-continuity checkpoint)
- Source 3126c74c: all 63 release gates PASS, browser 30/30. Artifacts: /mnt/project-files/convergence/evidence-3126c74c/ (server sha c29f44bf...a590; xqual debug mobile 7d161904...3056, TV ccfaedf3...094d). 4d609444 and 5d545ae7 artifacts and evidence preserved unchanged.
- Added: an offline entry older than the Home's last update is never auto-sent, even from the same device (conflict goes to the viewer; clock-unreadable timestamps fail safe). Retry and duplicate-submission tests added.
- Credential logging: Helix code contains no logging calls and no HTTP logging; the earlier KEYCODE lines came from the Android framework logging injected key events, produced by qualification automation (adb input), not Helix. Regression scan tests added; NativeLoginRequest/RefreshRequest now redact secrets in toString (latent exposure, never logged). Device confirmation with fictional credentials: NOT_RUN (Lenovo busy with another project's app; not interrupted).
- Physical matrix on 3126c74c: NOT_RUN (needs owner-authorized in-place update, tablet free).
