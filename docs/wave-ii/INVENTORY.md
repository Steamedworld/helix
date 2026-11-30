# Helix Wave II — Architectural Inventory

Baseline: `64e46b5b` (Trusted Home Release Candidate Gate). No later rehearsal commit was present on `master`.
Baseline re-verified in this environment before any change: backend 1055/1055, frontend 43/43, lint 0 errors / 2 warnings.

Classification key: **Q** implemented and qualified · **I** implemented but incomplete · **D** present but disconnected · **M** missing · **O** obsolete or duplicated.

## Repository and packages

| Area | State | Notes |
|---|---|---|
| pnpm workspace (`shared`, `backend`, `frontend`) | I | pnpm 10.28. Build authorization lived in deprecated `package.json#pnpm.onlyBuiltDependencies`; `pnpm-workspace.yaml` held an unfilled `allowBuilds` placeholder ("set this to true or false"). |
| Backend: Fastify 4 + Drizzle + better-sqlite3 | Q | 20 SQL migrations applied by the Drizzle migrator at startup. WAL + foreign keys on. |
| Frontend: React 18 + React Router 6 + Vite 5 | Q | Inline-style components over a token-based `global.css`. |
| Shared types (`@helix/shared`) | Q | Small; most API types live in `frontend/src/api/*`. |
| Lint (ESLint 9 flat) | I | `rules-of-hooks` was a warning with one live violation (Integrations.tsx). |
| GitNexus knowledge tooling | I | Banner committed; no local index. CLI runs via `npx gitnexus`; MCP tools not available in this environment; FTS extension cannot download (proxy). |

## Backend services

| Capability | State | Notes |
|---|---|---|
| Auth: bcrypt users, HTTP-only sessions, admin/user roles | Q | `routes/auth.ts`, `services/auth/*`. |
| Per-library permissions (`can_view` / `can_play`) | Q | `lib/permissions.ts`. Admin bypass. |
| Library scanner | I | Path-keyed incremental add; `missing_at` marking/recovery. **No** change detection (size/mtime), no media probing (codecs come from filenames only), no progress or cancellation, movies merged by title only (different years / editions collide), `media_files.path` unique globally. |
| Metadata (TMDB provider, scoring, enrichment queue, manual match) | I | Genres fetched from TMDB but **discarded** (no column). No cast/crew. No field locks — manual edits are not protected from refresh. |
| Artwork cache + signed artwork URLs | Q | |
| Search | I | `GET /media?q=` is a `LIKE` on title only. |
| Collections / smart collections | M | |
| Browse: recently added / unwatched / in-progress / genre / year | M | Only "recent" (created_at desc) and continue-watching exist. |
| Watch state + continue watching | Q/I | Per-user. No watchlist, no history management, no hide-from-continue, no reset. |
| Viewer preferences | M | |
| Recommendations | M | |
| Radarr/Sonarr read-only integrations + webhooks | Q | |
| Playback: direct play via signed byte-range stream | Q | `routes/stream.ts`, Range-correct. |
| Playback decision / remux / transcode | M | README states "no transcoding". `ffmpeg`/`ffprobe` are present on this host but unused by Helix. |
| Subtitles / audio track selection | M | |
| Hardware acceleration detection | M | Host has no `/dev/dri`, no NVIDIA device. |
| Playback sessions | I | **Defect:** `PATCH /playback-sessions/:id` does not check session ownership; `POST` does not check `can_play`. |
| Trusted Home federation (invites, catalog sync, tombstones, scheduler, diagnostics) | Q | Smoke 12/12, release gate 7/7 at baseline. |
| Remote playback proxy + signed refresh tokens | Q | |
| Federated progress (outbox, worker, reconciliation, per-user identity, rotation) | I | Lifecycle review found confirmed defects — see Phase 1. |
| Audit events + retention, progress retention | Q | |

## Frontend

| Surface | State | Notes |
|---|---|---|
| Dashboard (continue watching, recent, libraries) | I | Not personalized; no watchlist/recommendations. |
| Library detail / media grid / shows / show detail | I | No filters, sort, or persistence; 100-item fetch cap. |
| Media detail + player | I | Native `<video controls>`; no track menus, no buffering/error feedback beyond source errors, no keyboard shortcuts, resume seek on `loadedmetadata`. Progress can be written before the resume seek lands. |
| Trusted Homes admin (Nodes.tsx, 2.7k lines) | Q | |
| Settings | I | Admin/system oriented; no viewer preferences. |
| Responsive layout | M | `global.css` has no width breakpoints; fixed sidebar. |
| TV / native clients | M | Browser only. |

## Tests and release infrastructure

68 backend test files (vitest, isolated temp SQLite per test), 4 frontend test files (jsdom), `smoke:trusted-home` (in-process, two-identity simulation), `release-check:trusted-home` (7 gates). All in-process; no physical second Home.

## Smallest coherent extensions chosen

1. Phase 1 — config move, hook fixes, outbox/identity lifecycle repairs; no rewrites.
2. Phase 2 — `ffprobe`-backed stream inventory + a single decision engine feeding the existing `playback-source` contract; one ffmpeg streaming route (remux / audio transcode / full transcode) reusing the existing signed stream token; WebVTT subtitle route; capability report. Player extended in place.
3. Phase 3 — scanner change detection + progress/cancel + year-aware matching; genres/credits/locks tables; collections (manual + rule-based); SQLite FTS5 index behind a `SearchProvider` seam.
4. Phase 4 — preferences, watchlist, history controls, deterministic recommender, `/home` sections API; Dashboard becomes the personal Home.
5. Phase 5 — availability-aware unified browse/search over the existing replicated catalog, conservative equivalence grouping with explicit manual source choice, responsive CSS, isolated multi-instance journey test.
