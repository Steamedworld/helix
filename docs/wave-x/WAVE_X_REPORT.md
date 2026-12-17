# Wave X — release preparation report

**Result: software-qualified release-preparation candidate; production NO_GO.** Physical, storage and multi-Home operational qualification are NOT_RUN and recorded separately. No key was generated, nothing was published, deployed or distributed, no real Home or real drive was touched.

## Revisions
| Item | Value |
|---|---|
| Baseline | `integration/helix-administration` @ 6c7694d1 (qualified source b60eee39 is an ancestor; that branch is unchanged) |
| Branch | `integration/helix-release-preparation` (local until push is authorized) |
| **Final source revision (gated)** | **49ecad8d** |
| Later commits | documentation only (this report, evidence list) |

## Software qualification (exact revision 49ecad8d)
- Release check: **54/54 gates PASS** — the 50 Wave IX gates unchanged plus 4 new (`release_install_upgrade`, `release_hygiene_manifest`, `release_server_artifact`, `release_android_purity_identity`). Browser 30/30. Nothing skipped. Log: `evidence/release-gates-49ecad8d.txt`.
- Backend tests (full suite, run at 0af575b7; test files identical at 49ecad8d): 1903 pass, 1 environment-dependent skip (`adminLibrary` root-only test; passes 27/27 when run as an unprivileged user, done again this wave). Frontend: 196 pass.
- History of the gate runs, disclosed: run 1 had 4 failures — a date-dependent admin test (a harness login session carried real time against an injected 2026-12-12 clock; **test defect, no product code**), a test that rewrote a tracked evidence file on every run and so dirtied the tree, the Android build gate (Maven Central HTTP 429 throttling; passes with a mirror, rerun green) and the artifact gate (correctly refusing the dirty tree). Run 2: 54/54 at 0af575b7. Then artifact inspection found compiled benchmarks, qualification scripts, tests and the real-library export tool inside the server tarball; packaging was narrowed to runtime code and all 54 gates were re-run (run 3, final).

## X-A Release architecture — done (software)
`RELEASE_CANDIDATE_SPEC.md`: components, identities, profiles, versioning, reproducibility, dependency integrity, deployment shape, upgrade paths. New tools: `release-manifest.ts` (deterministic), `package-server.sh`, `verify-server-artifact.sh`.
Findings: (1) no deployment tooling existed (no image, unit or proxy config); (2) the server does not serve the web build; (3) the artifact must carry `.npmrc`/`.pnpmfile.cjs` for a frozen install; (4) the stale release checklist text ("migrations 0017–0031") still says that.
Reproducibility: server tarball identical across two builds on one machine; the four APKs also came out byte-identical across two builds on this machine (same checksums in runs 2 and 3). Cross-machine reproducibility is not claimed.

## X-B Installation and upgrade — done on synthetic Homes
New safety feature (small, in scope): **verified backup before migration**. With pending migrations and an existing database, the Home writes an integrity-checked, owner-only copy to `pre-upgrade-backups/` in its data directory first; if that fails it does not migrate; it never overwrites or prunes. 14 tests (`tests/releaseInstallUpgrade.test.ts`): clean install and boot; production configuration refuses to start without signing secrets; upgrade from schema 0026, 0031, 0033, 0036 with row counts, password/credential/device hashes, permissions (download off) and media file bytes preserved; a failing migration leaves the database exactly as it was; restore of the backup boots; crash between backup and migrate is recoverable. The exact-revision server tarball also installs from its own lockfile, boots in production mode on an empty directory and restarts (gate). Not covered: older than 0026, real data, TLS, other hosts.

## X-C Phone and tablet — prepared, NOT_RUN
`PHYSICAL_QUALIFICATION_MATRIX.md` (15 rows consolidating Wave VII, VIII, IX items). Isolated qualification APKs built from this revision with their own application ids (`app.helix.mobile.xqual`, `app.helix.tv.xqual`), verified with aapt2; release APKs verified free of demonstration content and unsigned. **Nothing was installed anywhere.** Needs owner authorization for KFRASWI (D-8). Lenovo/Samsung not scheduled.

## X-D Television — procedure only, NOT_RUN
`TV_QUALIFICATION_PROCEDURE.md`. TV remains NOT_ADMITTED; TV administration deferred; Cast BLOCKED; DLNA deferred.

## X-E Storage and recovery — BLOCKED on owner confirmation
`STORAGE_RECOVERY_PLAN.md` (builds on the Wave IX-Q Seagate plan). No drive touched, existing archives untouched.

## X-F Deployment rehearsal — designed, NOT_RUN
`DEPLOYMENT_REHEARSAL.md`: three-Home topology, private CA, reverse proxy requirements, 12 scenarios with pass criteria. Needs an approved isolated environment (D-7). TLS, proxies, separate hosts and real faults have never been exercised.

## Security review (bounded)
- No keystore, private key, age secret key or signing password in the tree; release variant has no signing config (test enforces).
- **Finding D-5 (medium, operational):** first-run `POST /auth/setup` is unauthenticated; whoever reaches a fresh Home first becomes administrator. Not changed. Recommend a one-time setup token in production; until then complete setup before exposure.
- **Fixed in this wave:** the server artifact shipped the compiled real-library export tool, benchmark and tests.
- Pre-upgrade backups are unencrypted and live beside the database (same exposure as the database); never pruned (D-11).
- Logs from the artifact boot contained no secret (checked in `verify-server-artifact.sh`).
- GitNexus impact tooling was not available in this environment; blast radius was assessed by reading callers: `src/index.ts` (entry only), `runReleaseCheck` (CLI and one test).

## Evidence (outside the repository: `/mnt/project-files/wave-x/evidence/`)
`release-manifest.json` (revision, dirty:false, migrations with checksums, artifact checksums), `SHA256SUMS`, server tarball `helix-server-49ecad8d.tar.gz` (16c1054a…8b8e1), `apks/` (debug and release-unsigned phone and TV, `BUILD_INFO.json`), `qualification-apks/` (xqual debug builds), gate log. APK checksums: mobile debug 844bc483…c8db, mobile release-unsigned 389d37c5…ced0, TV debug 1d95ee3a…75b7, TV release-unsigned 0d874385…5f74; qualification mobile 7a3cae92…c861, TV bc1bd5b6…5e99b. These are development builds: debug-signed or unsigned, not for distribution.

## Not done / not claimed
Physical phone, tablet, TV; real external drive; multi-Home TLS rehearsal; 24-hour soak (HOLD); FFmpeg contention (quiet machine only); real-Home upgrade rehearsal; signing; distribution; any real-library benchmark; governor activation; E5. Wave XI was not touched.

## Owner-controlled signing and distribution
`SIGNING_PROCEDURE.md`, `DISTRIBUTION_PROPOSAL.md`. Outstanding decisions D-1…D-13: `OUTSTANDING_DECISIONS.md`.

## Final admission recommendation
- Development: **GO** on 49ecad8d (docs head follows).
- Release-preparation software: **PASS** (54/54).
- Supervised physical beta on KFRASWI with the `.xqual` build and a synthetic Home: **recommended next, pending your authorization**.
- Staging / multi-Home rehearsal: pending D-7. TV: NOT_ADMITTED. **Production: NO_GO.**

## Consolidation addendum (2026-12-17)
Owner consolidation directive: Wave X now owns every outstanding physical and operational item from Waves VI–IX (`OUTSTANDING_OBLIGATIONS.md`, 18 items, all NOT_RUN) and maintains the single `ADMISSION_LEDGER.md`.
- **D-5 resolved:** one-time production setup token. Final gated source **80d23edf: 55/55 gates, browser 30/30**; the earlier 49ecad8d (54/54) is the accepted baseline. Disclosure: the first gate run with the token failed `browser_qualification` 22/23 (test harness issue, fixed in the test helper). New gate `setup_token_first_run`; the server artifact check proves the token on the packaged build in production mode (setup refused without it, accepted with it, token file owner-only, deleted after setup, absent from logs).
- New procedures: `SOAK_AND_CONTENTION_PROCEDURE.md`; phone matrix extended to 17 rows (release build, offline limits) per device.
- Artifacts for 80d23edf: `/mnt/project-files/wave-x/evidence-80d23edf/`.
