# Wave VII — Cinema OS: final frontend refinement pack (round 3)

Branch `design/helix-cinema-os`. Wave VI baseline a954ae9c untouched. No backend integration, no master merge, no deploy. Production NO_GO.
Code revision for the APKs: see the revision in the APK file names; later commits are documentation and evidence only.

## Refinements (one commit each)
1. **Tablet**: window class from available width (compact <600, medium 600–899, expanded ≥900), never a device model. Rail removed below 900 dp (bottom navigation); Ambient uses its own top navigation. Portrait: two-up Continue Watching, larger artwork, portrait "For You" cards. Landscape: immersive hero, contextual Continue Watching panel, proportionate title and Thread. Independent renders: Fire 8 portrait, Fire 8 landscape, 11-inch portrait, 11-inch landscape (`gallery#t-f8p`, `t-f8l`, `t-11p`, `t-11l`).
2. **Tablet Inspector** (Harbour Line): docked 372 dp (expanded), side sheet (medium), full-screen detail (compact). Series info, season and episode list, watched and in-progress states, Resume, Details, Watchlist, editions and sources.
3. **TV**: ten-foot UI kept. Initial focus on Home, per-row focus memory, focus restoration, dialog and panel focus containment, search keyboard navigation, player transport focus, back navigation. Eight deterministic D-pad tests (key-driven, Robolectric JVM) all pass; focus rings in the TV renders come from real focus, not a drawn outline. Matched pairs: Perihelion film detail, Harbour Line series, Perihelion Screening (same title, position, full-bleed artwork).
4. **Offline**: nine Downloads scenarios with matched demo data: Home unreachable, waiting for preparation, preparing on Home, downloading, paused, available offline, lease approaching expiration, failed, progress conflict. Offline warning stays prominent. No download manager is connected.
5. **Desktop (minor)**: Library toolbar no longer wraps awkwardly with the Inspector docked; series and season counts corrected; episode watched, in-progress and runtime shown.
6. **Seams**: `CinemaServices` presentation interface (web `services.tsx`, Android `Services.kt`), inert by default; demo timing adapters (`demo/demoServices.ts`, `DemoServices`) mounted only by the demo entry and debug launchers. `CinemaSource` unchanged. `PRODUCTION_REUSE.md` updated. Media3, MediaVault, authentication, federation, download workers and progress sync untouched.

## Verification
- Web: type check clean; cinema tests 5/5.
- Android JVM (Robolectric): all `:cinema-demo` tests pass (screenshots plus 8 focus tests).
- Both debug APKs rebuilt from the final code revision; application ids `app.helix.mobile.cinema` and `app.helix.tv.cinema`, label "Helix Cinema OS (demo)"; checksums in `SHA256SUMS`.

## Remaining visual deviations
- Blur and atmospheric lighting are not rendered in Robolectric stills; native motion not shown in stills.
- No prototype state exists for 11-inch portrait, tablet Inspector at compact and medium widths, or per-scenario Downloads; those are shown implementation-only (the available prototype Downloads state is used where one applies).
- TV: hint bar overlaps the last row at bottom right on film detail (cosmetic, open).
- Material icon vectors replace Phosphor on Android. Provisional artwork is a framed card, never full-bleed, by design.
- Hosted artifact page rendering not verified from here; the static bundle is.

## Evidence classes
- **Device runtime evidence**: see the Fire section below once recorded; TV runtime NOT_RUN (no hardware).
- **Renders**: Chromium (desktop) and Robolectric JVM (Android): not device screenshots.

## Fire KFRASWI physical qualification
PENDING owner access to the workstation. Install only `app.helix.mobile.cinema` with `adb install -r`; no uninstall, no data or log clearing; Orbified and unrelated apps untouched.

## Next
STOP for final owner approval. A separately authorized integration campaign follows.
