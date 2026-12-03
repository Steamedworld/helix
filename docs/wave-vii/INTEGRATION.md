# Wave VII integration: Cinema OS on the Wave VI platform

Branch `integration/helix-cinema-os`, started from the approved frontend checkpoint `f52a80a1` (source `4c0bfb77`;
the difference is documentation and evidence only, all 82 evidence hashes verified). Wave VI `a954ae9c` is an
ancestor. Both original branches are unchanged. Production admission remains NO_GO.

## Status by phase

| Phase | Web | Native (phone, tablet, TV) |
|---|---|---|
| A Auth, shell, identity | DONE (`44934492`) | NOT STARTED |
| B Real media | DONE (`c3af20d8`) | NOT STARTED |
| C Screening | DONE (`1ca9cf72`), controls keep the classic layout in Cinema colours | NOT STARTED |
| D Offline, MediaVault | Not applicable: browsers store no media (the Offline route says so) | NOT STARTED |
| E Connect, Trusted Homes, Control | Trusted Homes and Control DONE (`4ade4b92`, `8ed98e65`); Connect honestly unavailable in browsers | NOT STARTED |
| F Integrated qualification | Web software gates: see QUALIFICATION.md | Needs native work, Fire, owner authorization |

## Web: what is connected

* One session: the existing cookie session and `/api/v1/auth/*`. No second account system. Member switching on the web
  is sign-out and sign-in (a browser holds one member).
* `CinemaSource` implementation `cinema/data/helixSource.ts` over `/home`, `/search`, `/collections`, `/me/*`,
  `/shows`, `/seasons`, `/episodes`, `/media`. Reads are synchronous from a cache the adapter fills; mutations write
  through (Watchlist rolls back if refused). Fields the API lacks (director, runtime before probing, quality) stay empty
  and are hidden, never invented.
* Screening hosts the existing `LocalEnginePlayer` / `DirectPlayer`: decision engine, session lifecycle, revision-safe
  progress, conflict handling, failover, resume choice are unchanged. The Thread shows only the server-confirmed place.
* Settings: real device sessions and revoke; television pairing approve/decline (`/auth/pair/lookup`, `/pair/approve`).
* Trusted Homes: per-library sharing (browse / browse and play / stop), invitations, sync, end connection. Pairing grants
  no media. Member calls are refused by the server (403, verified).
* Control: Overview (Action needed from real health, sync, encoder and scan state), Libraries with scan, Devices, Playback
  capabilities, Activity (audit log). Unsupported areas are listed as unavailable; `/classic` keeps the old console.
* Honest failure: an unreachable Home shows a connection panel with the server's reason; there is no demo fallback.

## Demonstration isolation (web)

`ProductionApp` imports no `demo/` module, `Entry.tsx`, `Screening.tsx`, `Control.tsx` or `Ecosystem.tsx`; the design-review
chrome moved under `demo/` and is injected only by `CinemaApp`. Test: `helixSource.test.ts` walks the import graph. The built
production bundle contains none of: Perihelion, Alder Row, okafor, "Demonstration", "Design review", "Simulate". The demo build
(`VITE_CINEMA_DEMO=1`) still builds and keeps its review environment.

## Defect found and fixed during integration

`apiFetch` sent `Content-Type: application/json` on requests without a body; Fastify answers 400. Every bodiless DELETE or
POST (revoke invitation, revoke device, end relationship) failed. Fixed in `api/client.ts` with a test.

## Design deviations

* Web player controls are the classic HelixPlayer controls re-skinned with Cinema tokens (`.classic-host`), not the Cinema
  Screening control bar. Playback behaviour is the qualified one.
* Web Offline, Helix Connect and the Control sections without backend support show an honest unavailable panel.

## Native: what remains, and why it is not a re-skin

`:cinema-ui` carries simulated behaviour inside its screens, not only behind `CinemaServices`: `PhoneNav.dl` (simulated
downloads), `PhoneNav.online`, `tvBusy`, a simulated receiver in Screening/Remote, fake credential checks in `phone/Entry.kt`,
"alder-row" address check, TV "Simulate a paired code". Connecting native therefore needs, in order:

1. `HelixCinemaSource` in a new `:cinema-helix` module over `HelixApi` (same mapping as `helixSource.ts`), release-linked.
2. Entry screens parameterised by `AppViewModel` (Connect, SignIn, Members, TV pairing via the existing protocol); remove demo
   copy from release paths.
3. Screening: embed the existing Media3 `PlayerViewModel`/engine surface under Cinema chrome; keep the Wave VI repairs
   (player disposal off the IO thread, paused-seek behaviour, track selection, subtitle offset).
4. Downloads: replace `PhoneNav.dl` with the Wave VI `OfflineHub`/WorkManager state; keep MediaVault encryption untouched.
5. Connect: existing receiver and handoff; Trusted Homes native view only where Wave VI already has it.
6. Release dependency graph: `:cinema-ui` and `:cinema-helix` in release, `:cinema-demo` debug only; add an APK content check.

Build environment note (this container, 2026-12-03): the Android SDK installs, but Maven Central answers HTTP 429 for the
Android Gradle Plugin's transitive POMs, so `./gradlew -PwithAndroid` does not complete here. Native work needs a build
environment without that rate limit (the owner's workstation through a Remote Control session, or a later retry).

## Physical qualification

Not run for the integrated build. Installing the integrated app on the Fire needs separate owner authorization. Wave VI and
frontend Fire PASS results are not carried forward to this build.
