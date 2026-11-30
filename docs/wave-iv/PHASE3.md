# Wave IV · Phase 3 — Tablet

One APK serves phones and tablets; layout is a pure function of window width (`core-design` `AdaptiveLayout`, unit-tested), so it is identical for tablets, foldables, split-screen and free-form windows.

| Width | Class | Navigation | Library |
|---|---|---|---|
| < 600 dp | Compact | bottom bar | grid, details opens full screen |
| 600–839 dp | Medium | navigation rail | wider grid |
| ≥ 840 dp | Expanded | navigation rail | master-detail: grid + 420 dp details pane |

- **Resize / rotation**: the activity declares `configChanges` and is resizeable, so it is not recreated. The player lives in a ViewModel, the session in `AppViewModel`, and the master-detail selection is `rememberSaveable`; none of them restart on rotation, split-screen or resize.
- **Tablet playback**: same `PlayerScreen` (letterboxed `PlayerView`), tablet type scale from `HelixType`.
- **Device registration**: the tablet registers as `android_tablet` (smallestScreenWidthDp ≥ 600) so it shows separately in device management.

## Verification
| Check | Result |
|---|---|
| AdaptiveLayout breakpoints/rail/master-detail/resize purity (5 JVM tests) | PASS |
| `assembleDebug`, `lintDebug` | PASS |
| Rotation/resize with playback on an emulator or physical tablet | **NOT_RUN** (no KVM, no device; not authorized) |
