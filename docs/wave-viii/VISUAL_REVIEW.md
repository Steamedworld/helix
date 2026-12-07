# Wave VIII-Q visual review (workstream G): executable screenshots

This is evidence for the owner's review. **It is not an owner approval.**

## Web Cinema OS, intelligence screens
Script: `packages/backend/tests/browser/intelligenceVisualReview.ts`.
- **Setup:** a real backend and the built frontend, with Chromium driven by Playwright. Intelligence is enabled in deterministic mode with no model. The catalogue is 12 synthetic titles in four languages.
- **Capture:** 11 screens at desktop (1280×800) and phone (390×844) size, each taken after an explicit settle condition.
- **Checks:** an axe scan of each screen for serious or critical findings.
- **Summary:** `evidence/intelligence-visual-review.json`. The PNGs are kept with the project files, not in git.

First pass: 22 screens, 3 with axe findings, plus defects found by looking at the images. Every one was fixed and verified by a second capture:

| # | Defect | Where | Fix |
|---|---|---|---|
| G-1 | axe `aria-required-children` (critical, 7 nodes): status rows had no cells | Control → Intelligence | `rowheader` / `cell` roles, table label |
| G-2 | axe `scrollable-region-focusable` (serious): the fixed-height title panel scrolls but could not be reached by keyboard. This is a Wave VII component, first exercised at phone size here | Detail, phone | the panel is now a labelled, focusable `tabpanel` |
| G-3 | Edges were drawn through theme and creator labels (translucent fills) | Constellation map | opaque underlay beneath tinted shapes |
| G-4 | The focus label overflowed its circle ("he Quiet Har."), and titles were cut at 14 characters with room to spare | Constellation map | larger focus circle, wider node labels, outer ring kept inside the frame |
| G-5 | At phone width the Inspector stayed as a side column, so titles, badges and buttons overlapped and clipped | Constellation, phone | below 760 px the Inspector moves under the content; list rows wrap |
| G-6 | "dramas about grief under two hours" ignored the length limit (it became search words) and returned a 141-minute film | Ask Helix | spelled-out durations in en/es/fr/de are read as length filters; covered by a test |

Second pass: **22 screens, 0 serious or critical axe findings, 0 page errors.**

Observation, not changed: the web shell keeps its 72 px navigation rail at phone width. The phone experience is the native app, whose screens follow.

## Native phone and tablet intelligence (Robolectric, synthetic fixtures)
- **Coverage:** 17 screenshots across phone and tablet (portrait and landscape): discovery, discovery without a model, themes, constellation map, list and inspector, curator on and off, Ask, and Detail.
- **Fixes:** the earlier review found inner panel padding, unlabelled map nodes, the map falling below the fold on wide screens, a truncated Reset key, chips that looked like controls, an admin-confirmed colour that matched inferred, and a cramped small constellation. All were fixed in `d7f0d426`.
