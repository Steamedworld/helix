# Wave VII integration: Cinema OS on the Wave VI platform

Branch `integration/helix-cinema-os`, started from the approved frontend checkpoint `f52a80a1` (source `4c0bfb77`;
the difference is documentation and evidence only, all 82 evidence hashes verified). Wave VI `a954ae9c` is an
ancestor. Both original branches are unchanged. Production admission remains NO_GO.

## Status by phase

| Phase | Web | Native (phone, tablet, TV) |
|---|---|---|
| A Auth, shell, identity | DONE (`44934492`) | DONE (`9d06a6ba`) |
| B Real media | DONE (`c3af20d8`) | DONE (`9b55690d`) |
| C Screening | DONE (`1ca9cf72`), controls keep the classic layout in Cinema colours | DONE (`b6acfcfe`), Cinema controls over the Wave VI Media3 player |
| D Offline, MediaVault | Not applicable: browsers store no media (the Offline route says so) | DONE (`af42f0b7`), phone and tablet |
| E Connect, Trusted Homes, Control | Trusted Homes and Control DONE (`4ade4b92`, `8ed98e65`); Connect honestly unavailable in browsers | Connect DONE (`7c6c7de1`); Trusted Homes honest empty state; Control and TV admin deferred |
| F Integrated qualification | Web software gates: see QUALIFICATION.md | Release purity check; Fire pass: see Physical qualification |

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

## Native: what is connected

* One account: `HelixAccount` wraps the Wave VI `AppViewModel` and native `SessionManager`. Entry (Find your Home, Sign in,
  Who's watching) and television sign-in by code (`/auth/pair/*`, approved from a phone's Settings) use it. No second
  account system, no fake credential check, no fixture address.
* `:cinema-helix` (release-linked) holds the production adapters. `HelixCinemaSource` mirrors `helixSource.ts` over
  `HelixApi` (Home lanes, search, titles, shows, seasons, episodes, credits, genres, collections), per member. An
  unreachable or empty Home shows an honest state; it never falls back to fixtures.
* Screening: `HelixScreening` adapts `PlayerViewModel` (Media3 engine, PlaybackController, progress conflict, failover,
  resume, the verified MediaVault offline copy). Each viewing has its own ViewModel store, cleared on leave, so the
  player's final save runs as in Wave VI. Picture-in-picture eligibility is kept. The TV player handles remote media keys.
* Downloads (phone, tablet): `HelixOffline` over `OfflineHub` (WorkManager, leases, MediaVault encryption at rest,
  offline progress queue and reconciliation). Rows come only from the download record. Federated titles are refused
  by the Home (`federated_download_disabled`) and the sheet says no download is offered. Storage-limit choices are the
  Wave VI ones (2, 8, 32 GB, none). Plaintext media is never written by the Cinema layer.
* Helix Connect over `/api/v1/cast/*`: `HelixConnect` sends from phones and tablets, `HelixReceiver` receives on the
  television (opt-in on that television, on-screen acceptance, Back declines, bridged to the player). Google Cast is
  shown BLOCKED, DLNA DEFERRED; neither is offered.
* The signed-in path of both apps is Cinema OS; the classic signed-in screens were removed.

## Demonstration isolation (native)

`:cinema-demo` is `debugImplementation` only. It supplies the review source, simulated screening, downloads, Connect and
review dialogs, and now also every simulation label ("PLAYBACK SIMULATED", "SIMULATED", "DEMO · LOSE CONNECTION");
`:cinema-ui` carries none. `scripts/check-release-purity.sh <apk>...` fails an APK that contains `app.helix.cinema.demo`
classes, the review fixtures or artwork, a simulation label, or any of the 77 fictional names and titles read from the
shared `fixtures.json`. Release APKs pass; debug APKs fail it, as the positive control.

## Defects found and fixed (native)

* The television header showed the fixture text "INES · 20:14" in every build. It now shows the signed-in member and the
  local time.
* `:cinema-demo:generateDebugLintModel` read the generated demo assets without depending on their copy, so
  `:app-mobile:lintDebug` (a release-check gate) failed in a clean build. The task now runs after the copy.
* Cinema TV player handled only D-pad seeking; remote play/pause, rewind and fast-forward now work.

Found on the Fire (physical pass below) and fixed in the Wave VII fix commit:

* Meta lines showed "0" years and "0 episodes" for titles the Home gives no year or episode count. Fact lines now join only
  the facts that are known (`facts`, `yearLabel`, `lengthLabel`).
* Playing a downloaded title with the Home unreachable said "Playback isn't available here". Screening now plays the
  device's available copy when the title cannot be loaded.
* The offline player never showed Finished: the Wave VI `PlayerViewModel.beginOffline` cleared `ended` on every state
  update. It now keeps the ended state until playback restarts.
* Play on a series from the Home hero sent the show id ("This video can't be played"). Series now resolve a play target
  (the resume episode, else the first unwatched, else the first); Screening waits for the seasons, then says "Nothing to
  play yet" if none load.
* "Play the next episode" was never offered: `HelixApi.nextEpisode` (Wave VI) parsed the episode at the top level, but the
  Home answers `{"episode": …}`. Fixed with a unit test against the Home's envelope.
* A series opened cold showed no episodes: Cinema screens did not recompose when the source's data arrived. Every source
  read now observes the source version, and a series whose seasons came back empty is fetched again.

## Design deviations (native)

* Downloads storage limits are 2, 8, 32 GB or none (Wave VI values), not the design's 16, 32, 64 GB.
* Trusted Homes on native shows an honest empty state pointing to Helix Control on the web; the native app has no
  federation API client.
* The television's "Play automatically" choice is kept from Wave VI settings but has no Cinema control yet.
* Picture-in-picture does not hide the Cinema controls (the classic player hid them); they auto-hide after 4 seconds.
* Not built: native Control and TV administration (deferred), Google Cast (BLOCKED), DLNA (deferred).

Known pre-existing test limitation: `:cinema-demo:testReleaseUnitTest` cannot run (113 errors, "Unable to resolve
activity"), because `ui-test-manifest` is debug-only; the canonical run is `testDebugUnitTest`.

## Physical qualification

Fire HD 8 (KFRASWI, Fire OS, phone/tablet layout), integrated debug build `app.helix.mobile.cinema` installed alongside
the Wave VI app (not uninstalled, not overwritten; its data, downloads, Orbified and device logs untouched). Home: a
throw-away qualification Home on the workstation, reached over `adb reverse`, members with and without download rights.
Raw evidence (screenshots, file listings, crash buffer) stays local in `data/wave-vii-evidence/fire-integrated/`.

| Check | Result |
|---|---|
| Install alongside Wave VI | PASS |
| Find your Home, sign in over the real Home | PASS |
| Home lanes from the real Home, no demonstration content | PASS (after the facts fix) |
| Film playback, subtitles, Finished panel | PASS |
| Download tiers with the Home's estimates; Original download | PASS |
| Download encrypted at rest (HXE2 header; no Matroska/MP4 markers; no other file over 100 kB) | PASS |
| Home unreachable: honest state, no demo fallback | PASS |
| Offline playback with offline audio tracks; offline Finished | PASS (after fixes) |
| Reconnect via Try again | PASS |
| Series play from the hero; episodes on a cold Detail open | PASS (after fixes) |
| Next episode offered and played; last episode ends without a next | PASS (after fix) |
| Play on TV with no television: honest empty state, Google Cast stays optional/blocked | PASS |
| Crash buffer since the start of the pass | PASS (0 entries) |
| Member switch, sign-out, picture-in-picture, landscape tablet | NOT_RUN |
| Television (Cinema TV, pairing, incoming handoff) on hardware | NOT_RUN (no TV device approved) |
