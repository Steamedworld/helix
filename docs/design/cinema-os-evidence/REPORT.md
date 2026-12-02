# Wave VII — Cinema OS: owner review pack (frontend only, round 2)

Branch `design/helix-cinema-os` on the Helix repository. Wave VI baseline a954ae9c untouched. No backend integration, no master merge, no deploy.

## What changed this round
1. **Preserved**: branch pushed (no force); clean-clone check: web build identical to the review build, both debug APKs build.
2. **Gallery**: `gallery/index.html` has 36 matched prototype-versus-implementation pairs matched by screen state and viewport class (desktop 18 states incl. Inspector, Film, Series, Screening, Recovery, Control; phone; tablet; television). Deviations are written under each pair.
3. **Tablet**: Ambient now has the Continue watching panel and fixed-width Resume and Details keys; You shows Connect and Settings beside the list (at 840 dp and wider).
4. **Reusability**: `PRODUCTION_REUSE.md`. The review overlay moved out of the reusable `:cinema-ui` module into `:cinema-demo`.
5. **Fire tablet safety**: debug APKs now use `app.helix.mobile.cinema` and `app.helix.tv.cinema` with the label "Helix Cinema OS (demo)". They coexist with the qualified `app.helix.mobile` / `app.helix.tv`; the production launcher is not exposed by these builds.

## How to look (no backend)
See `LAUNCH.md`. Desktop: static bundle `helix-cinema-web-review-build.tgz` or `VITE_CINEMA_DEMO=1 npx vite --port 5199` then `/cinema`. Private Artifact: https://claude.ai/artifact/KP7vsARybppeptXjcmHZfZ. The server holds the 98 files; I could not open the hosted page, so rendering there is unverified.

## Open deviations that remain (also in the gallery)
- Tablet portrait: prototype has no side rail and a two-up Continue row; impl uses an 80 dp rail.
- Tablet Inspector: prototype docks a series in a narrow panel; impl docks a film in a wider panel.
- TV: renders show no focus rings (focus is not driven in the JVM render); TV film detail and Screening show different titles than the prototype pair.
- Blur and atmospheric lighting are not rendered in native renders (JVM). Native animation is not shown in stills.
- Material icon vectors replace Phosphor on Android. Provisional artwork is a framed card, never full-bleed, by design.
- No separate 11-inch tablet render yet.

## Evidence classes
- **Runtime evidence on a device: NOT_RUN.** No device is reachable from this environment. The Fire KFRASWI install, focus behaviour, TalkBack, blur and animation are unverified. Install steps are in `LAUNCH.md` (install only the `.cinema` packages with `adb install -r`; no uninstall, no data clearing, no log clearing, no Orbified).
- **Renders**: Chromium (desktop) and Robolectric JVM (Android) in `screens/`; these are not device screenshots.

## Deferred by owner direction
Native Helix Control and TV administrative functions. Google Cast BLOCKED, DLNA deferred.

## Next
STOP. Explicit owner approval of the visual experience is required before any integration.
