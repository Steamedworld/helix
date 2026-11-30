# Wave II — Phase 4: Personalized experience

## What existed
A dashboard with "Continue watching" (latest 4) and the 12 most recently created items; viewer preferences from Phase 2 (audio/subtitle language, subtitle mode, quality). No watchlist, no browsable history, no recommendations, and the next-episode countdown always auto-played.

## What was implemented

### Personal Home — `GET /api/v1/home`
Rows, in order, each omitted when empty or hidden by the member:

| Row | Source |
|---|---|
| Continue watching | member's unfinished, started films/episodes, most recent first |
| Next up | next episode of series the member finished an episode of (in-progress ones stay in Continue) |
| Your watchlist | member's watchlist |
| Because you watched *X* | up to two rows seeded by the member's most recent finished titles |
| Picked for you | overall recommendations, each with a reason |
| Recently added | permitted catalog, newest first |
| Household collections | up to three admin-curated collections, filtered per member |

### Watchlist — `GET /me/watchlist`, `GET|PUT|DELETE /me/watchlist/:id`
Personal (no route accepts another member's id), idempotent, permission-checked on add (404 for media the member cannot see). Finished films drop off automatically; entries for media whose library access was revoked are hidden and return with access. Migration `0022_personal_experience` (additive table).

### History — `GET /me/history`, `DELETE /me/history/:id`
The member's own `watch_states`, newest first. Removing an entry deletes only that member's local position for the title; it never contacts or alters a Trusted Home. Opening a title, reading it, or asking for a playback decision records nothing.

### Recommendations — `GET /me/recommendations[?seed=]`
Local and deterministic (`services/viewer/recommendations.ts`):
- **Signals**: only the requesting member's finished titles or titles watched ≥ 30 %, episodes counting toward their series, plus their watchlist at half weight; recency-weighted (30-day half-life style decay).
- **Profile**: genre affinities and people affinities (director/creator ×2, writer ×1, cast ×1).
- **Candidates**: films and series in the member's permitted libraries that they have not finished and that are not on their watchlist.
- **Score**: genre overlap (normalised by the candidate's genre count) + 1.5 × people overlap. Ties broken by year, title, id — the same inputs always give the same list.
- **Reason**: "Because you watched *X*" (the seed sharing most with the title) or "More *Genre*".
- No other member's activity, no network call, no model download. Disabled per member with `recommendationsEnabled: false`.

### Preferences (extends Phase 2's per-member document)
`autoplayNext` (next-episode countdown on/off — now honoured by the episode end panel), `recommendationsEnabled`, `homeHiddenRows`. Validated server-side; unknown values rejected.

### UI
Home rebuilt as horizontally scrolling rails (keyboard and touch scrollable, reasons under suggestions); Watchlist and History pages; watchlist toggle on film and series pages (optimistic with rollback); "Your preferences" panel in Settings for every member.

## Household privacy
- Every personal route acts on the signed-in member only; there is no parameter, admin or otherwise, to read another member's Home, watchlist, history or recommendations.
- Recommendations for one member are byte-for-byte unchanged by another member's viewing (tested).
- All rows are filtered by the member's library permissions; titles from libraries a member cannot see never appear, even as suggestions.

## Tests
- `tests/personalExperience.test.ts` (13) with synthetic members *alice*, *bob* and *carol*: cold start, explained deterministic recommendations, cross-member isolation, permission scoping, weak-signal threshold, watchlist privacy/idempotence/revocation, history scoping and non-recording on page open, next-up/continue transitions, preferences hiding rows and disabling suggestions per member, household collection filtering on Home, no paths in Home payloads.
- Frontend: `Dashboard.test.tsx` (2), `PreferencesPanel.test.tsx` (PreferencesPanel + WatchlistButton, 2).
- Fixed along the way: provider metadata containing only genres/credits crashed the metadata write path with an empty `UPDATE`.

## Limitations
- Recommendations are content-based only (genres, people); they do not use ratings, runtime or collaborative signals, by design (household privacy, no cloud).
- "Next up" considers series where the member finished at least one episode; it does not suggest season premieres of unstarted series.
- History removal does not withdraw progress already pushed to a Trusted Home.
