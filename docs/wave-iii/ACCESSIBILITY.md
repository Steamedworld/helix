# Accessibility and large-screen readiness (Phase 5)

Qualified in real headless Chromium 158 (`tests/browser/browserQualification.ts`, evidence in `evidence/browser-qualification.json`):
- axe-core: no serious or critical violations on sign-in, dashboard, libraries, settings, nodes, media detail with player.
- First Tab stop is a "Skip to content" link; one `main` landmark; navigation landmark.
- Player: every button has an accessible name; `k` pauses; real playback advances.
- Layouts at 1920×1080 (also at 2× pixel ratio), tablet, phone: no horizontal scroll; at ≥1900px every control is ≥32px (36px by CSS).
- Reduced-motion + forced-colours contexts render.

Defects found by this run and repaired: signing in crashed the app (server sends `displayName`, UI read `display_name`); unlabeled form fields (sign-in, setup and 12 others); low-contrast secondary text (tokens `--ink-3`/`--ink-4` raised); no skip link; touch targets too small on large screens; the failover prompt was not wired into the local player.

Not covered: screen readers, other browsers, high-contrast OS themes beyond the forced-colours emulation, captions UX with real subtitle tracks, 4K physical displays (the 4K case is emulated with a 2× device pixel ratio).
