# Wave IV · Phase 5 — Continuity, switching, packaging, qualification

| Item | Result |
|---|---|
| Cross-device progress continuity, no stale overwrite | `watch_states.revision` (migration 0029), `base_revision`/`force`, 409 `progress_conflict`, atomic CAS; native clients stop writing and ask. `tests/progressContinuity.test.ts` 9/9; Kotlin conflict/adopt/keep tests. See `CONTINUITY.md` |
| Web "continue on another copy" lost the position | Fixed: `MediaDetail` applies the carried `resumeAt` (`lib/switchResume.ts`, tested) |
| Completed source switch in a real browser | PASS (Chromium + three real Homes, simulated multi-Home): offered the equivalent copy, chose it, it played |
| Native source switching | Bounded recovery → `SwitchOffer` → continue from confirmed position (Kotlin tests); device NOT_RUN |
| Multi-device consistency | concurrent writers: exactly one wins; households isolated |
| Native compatibility matrix | `NATIVE_COMPATIBILITY.md`, generated from real Home decisions (6 tests) |
| Packaging | `scripts/package-apks.sh`: debug + unsigned release APKs, `SHA256SUMS`, `BUILD_INFO.txt`; `INSTALL.md`. No Play publishing, no production key, no bundled credentials |
| Legacy Trusted Home credentials | runbook in `LEGACY_MIGRATION.md` (no behaviour change; clients never hold federation credentials) |
| Physical qualification kit | `physical-qualification/` N1–N15 (PASS/FAIL/BLOCKED/NOT_RUN), all NOT_RUN |
| Release gate | Wave III's 15 gates preserved; added `native_auth` (+pairing), `native_continuity`, `native_client_core_tests`, `native_client_real_home`, `native_android_build` |
