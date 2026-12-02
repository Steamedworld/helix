# Cinema OS: what carries into production and what does not

Status: audit only. No integration has started. Approval of the visual experience comes first.

## Principle
The approved presentation is reused as is. Integration connects it to existing services through the seams below; it does not recreate screens.

## Web (`packages/frontend/src/cinema`)
| Reusable presentation | Not production (stays demo/review) |
|---|---|
| `components/*` (Key, Thread, Stage, Tiles, Overlay, States, Mark) | `demo/*` (demoSource.ts, fixtures.json, artIndex.json, art/): fictional titles and provisional artwork |
| `screens/*` (Ambient, Browse, Detail, Entry, Ecosystem, Control) | `entry.tsx` (demo mount, selected only by the `@cinema-entry` alias when `VITE_CINEMA_DEMO=1`) |
| `Shell.tsx`, `CinemaContext.tsx`, `cinema.css`, `fonts.ts` | `VITE_CINEMA_REVIEW` in-memory router (review build only) |
| `data/types.ts`: the `CinemaSource` contract | `demo/demoServices.ts`: the timing adapter behind `CinemaServices` (mounted only by `entry.tsx`); simulated review controls ("Simulate an interruption", "DEMO · LOSE CONNECTION", Offline lease actions) and the DEMONSTRATION strip in the Shell |

Seams: (1) implement `CinemaSource` over the real API client; (2) `services.tsx` defines `CinemaServices` (`every`: playback, Connect clock, scan; `after`: launch, controls idle, Connect handshake, invitation, rotation). Screens use only `useServices()`, never `demo/*`. The default is inert, so the presentation fabricates no progress unless a host supplies services. Integration provides an implementation backed by the qualified player, download and Connect services and removes the review-only controls.

## Android (`clients/android`)
| Reusable presentation (`:cinema-ui`) | Not production |
|---|---|
| `Tokens.kt`, `Components.kt`, `Art.kt`, `Tiles.kt`, bundled fonts + OFL notices | `:cinema-demo` (DemoSource, fixtures, artwork, screenshot tests) |
| `Model.kt`: the `CinemaSource` contract | `phone/Review.kt` review overlay (DEMO chip, journey jumps) |
| `phone/*`, `tv/*` screens and navigation | `app-mobile/src/debug`, `app-tv/src/debug` launch activities and manifests (debug source sets only) |
| `Services.kt`: `CinemaServices` (playbackTick, downloadStep, connectHandshake, launchDwell, controlsIdle) and `LocalCinemaServices`, inert by default | `:cinema-demo` `DemoServices` (the timing adapter, provided only by the debug launcher activities and tests); review controls in `PhoneReview.kt` |

Seams: provide a `CinemaSource` backed by the Wave VI repositories, and provide a `CinemaServices` wired to Media3, the download workers and federation through `LocalCinemaServices`. `:cinema-ui` has no import of `:cinema-demo`. Release builds already exclude `:cinema-ui` and `:cinema-demo` (debug-only dependencies); adopting `:cinema-ui` in release is part of integration, after approval.

## Not touched
Auth, Media3 player, MediaVault, progress sync, download workers, federation, release signing.
