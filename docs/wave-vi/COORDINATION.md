# Wave VI coordination

Owner: cloud lane (this file). Local lane appends its own sections under "Local lane" only.
Classifications: PASS / FAIL / BLOCKED / NOT_RUN. Compilation is not runtime qualification; JVM tests are not device qualification; a TV APK on a tablet is not Android TV qualification.

## Branches
| Lane | Branch | Base | Pushed |
|---|---|---|---|
| Cloud | `claude/wave-vi-reliability` | `a675e0d2` (Wave V, on origin) | no (owner authorization required) |
| Local | `claude/project-thread-8gf792` (isolated worktree) | `a675e0d2` | no |

Integration is by reviewed commits (cherry-pick or merge by the cloud lane); no force-push, no merge to master, no production deploy.

## Ownership
| Area | Owner | Files |
|---|---|---|
| Backend services, migrations, release gate | cloud | `packages/backend/**`, `packages/shared/**` |
| Web frontend | cloud | `packages/frontend/**` |
| Gradle wrapper checksum, dependency verification, locking | cloud | `clients/android/gradle/**`, `gradle-wrapper.properties`, `verification-metadata.xml` |
| Offline, quality tiers, Connect (Kotlin modules) | cloud | `clients/android/core/**` (non-device parts) |
| SDK/toolchain, APK builds, device runs, device-specific repairs | local | `clients/android/app*/**` targeted fixes, `docs/wave-vi/devices/**` |

Rule: the local lane asks before editing a cloud-owned path and sends a defect report instead of a patch when a cloud module is actively changing.

## Interface changes (cloud -> local)
- None yet affecting Android builds. Gradle wrapper/verification changes will be announced here before commit.

## Confirmed defects
| # | Found by | Defect | Status |
|---|---|---|---|
| 1 | cloud | Relayed (proxied) remote playback that failed mid-stream stayed on "Reconnecting…" forever and never offered another copy (`HelixPlayer` recovery had no deadline) | repaired, unit-tested, browser-verified |
| 2 | cloud | After "Continue on another copy" the new copy asked the viewer to confirm the resume position a second time and sat at 0:00 | repaired, browser-verified |
| 3 | cloud | Release gate reported browser qualification as PASS while one check was NOT_RUN | repaired (gate now fails on any inner NOT_RUN) |

## Qualification results
| Item | Result | Evidence |
|---|---|---|
| Chromium outstanding check (non-zero source switch) | PASS after repair (was NOT_RUN) | `docs/wave-vi/evidence/browser-qualification.json` |
| Physical phone / tablet / Fire / TV | NOT_RUN | local lane: Lenovo held by another session, Fire on another ADB server, Samsung not connected, no Android TV |

## Pending integration
- Local lane toolchain findings (SDK, exact-revision APK builds).

## Blockers
- Physical devices (above). Google Cast App ID (owner must register). Owner authorization for any push.

## Cloud lane status (latest)
Commits on `claude/wave-vi-reliability`: Phase 1 reconciliation (browser 30/30 PASS), Phase 2 offline tiers/artifacts (migration 0032), Phase 4 legacy retirement and upgrade tests (0033), Phase 3 Connect (c23d3c03), credential-scope tests, Phase 5 release gate and docs (e9ee7309).
Backend 1408 tests (3 fixed after the full run, re-verified), frontend 118, Kotlin core-cast/offline JVM passing. Lint and typecheck clean.
Local lane open items (cloud cannot do): physical devices, player exit crash and paused-seek fixes (cherry-pick when landed), APK builds from final HEAD (no SDK in cloud), Downloads UI/WorkManager, signing by owner.
Blocker: Google Cast App ID (owner registration). No push has been made.

## Local lane commits awaiting integration (branch claude/project-thread-8gf792, unpushed)
6bc19799 player-exit crash and paused position; 877db6d0 audio switch on converted streams; 9173db54 subtitle offset on restarted streams; 0f3c7f5f offline playback data source; 8cfc246f device report. Touches PlaybackController.kt, PlaybackTest.kt, PlayerViewModel.kt, Media3Engine.kt. Cloud lane edited none of these. Integration needs a bundle transfer or an owner-authorized push.

## Integration (local lane)
Both lane branches are on origin and merged into `integration/helix-wave-vi`; the sections above are historical. Current state: `INTEGRATION.md`.
