# Wave II — Phase 5: Unified Home

## What existed
Trusted Home catalogs were imported as separate libraries, so a film held on both Homes appeared twice in search and on Home. Tiles from a Trusted Home always reported "available", even when that Home was offline. `getPlaybackSource` handled one item id at a time, with no notion of "the same title on another Home". Importing a Trusted Home's catalog did not update library search. `GET /media/:id/files` returned raw filesystem paths to any member allowed to play. The layout had a fixed sidebar with no narrow-screen behaviour.

## What was implemented

### Title equivalence (`services/library/unify.ts`)
Two copies count as the same title only on strong evidence: the **same kind and TMDB id**, or the **same kind, title (case and space-insensitive) and known year**. Only films and series are unified. Grouping is limited to libraries the viewer may see, so a copy in a hidden library is never revealed (not even its Home's name). If a group would hold two items from the same Home, it is treated as ambiguous and split back apart. When a group has a copy on this Home, that copy represents it.

- Search results and the Home rows (watchlist, because-you-watched, picked for you, recently added, collections) show **one card per title**, with `alsoOn` listing the other Homes by name. Continue watching and Next up keep the exact copy being watched.
- Recommendations never suggest another Home's copy of a title the member has already seen.

### Conservative source selection — `GET /api/v1/media/:id/sources`
This lists every copy the viewer may **play**. A copy they can see but not play is left out. Each copy has a state: `ready`, `missing`, `offline`, `unverified` or `unsupported`. The order of choice is:
1. a copy on this Home with a present file. Higher resolution wins among local copies, but a local copy always beats a remote one, even when the remote copy has higher resolution;
2. otherwise, a Trusted Home copy whose Home was **last seen online** and advertises remote playback.

An offline, errored, never-checked or unsupported Home is never chosen. In that case the response carries a plain reason instead. Nothing in this route makes a network call, and nothing is written. Playback itself still goes through the existing `playback-source` path, which re-verifies with the Trusted Home and keeps the federation token server-side (proxy stream).

`resume` is the member's own most recent unfinished position on **any** copy of the title. The UI only ever offers it as a button ("Resume from 20:00"), never applies it automatically, and does not offer it over the member's own progress on the copy on screen. Choosing it writes nothing; progress is saved by normal playback. This respects "never apply remote progress merely because a media page opened."

### Cards
`available` is now true for a Trusted Home copy only when it has files **and** its Home was last seen online. `alsoOn` is the list of other Home names; Home addresses are never included.

### Search stays in step with Trusted Homes
`importCatalog` reindexes the imported items. When items or libraries were removed, it also runs the count-checked rebuild. The rebuild never throws.

### Path hygiene
`GET /media/:id/files` drops `path` for non-admin members.

### UI
- **Sources notice** on the media page. It shows "Play from Cabin" (or "Play the copy on this Home") when another copy is the one that would play, "Also on …" when there are several copies, the reason when nothing can play, and the explicit resume offer.
- **Tiles** show "Also on …" and a `+N` badge.
- **Responsive shell.** At 900px and below, the sidebar becomes a drawer opened from a top bar. It closes on navigation, on the scrim, or with Escape. It respects reduced motion, and the menu button exposes `aria-expanded`/`aria-controls`.

## Integrated acceptance journey — SIMULATED (manual-token pairing; backward-compatibility regression)
`tests/unifiedHomeJourney.test.ts` starts **two real Helix servers on 127.0.0.1 random ports**, each with its own database and media folder of synthetic bytes. A's admin pairs them over real HTTP (B issues its federation token; A adds B, tests the connection, and syncs). Member alice is granted both libraries. The journey:

1. **Discover:** "dune" returns a single card (local, `alsoOn: ['Cabin']`); "solaris" returns the Trusted Home title as available.
2. **Select:** Dune → this Home's copy (even when asked from the remote copy); Solaris → Cabin.
3. **Play:** Solaris resolves to `remote_direct` through the proxy, with no direct URL offered because B is on loopback. A ranged request returns 206 with the exact bytes of B's file. Local Dune plays from this Home (206).
4. **Resume:** progress saved on local Dune is offered from the remote Dune's page, and Home's Continue row shows it.
5. **Privacy:** no progress outbox rows on A, no `remote_watch_progress` rows on B, and no push status. Progress sync stays opt-in.
6. **Return Home with B gone:** B is shut down and A's sync fails, marking B not online. Solaris then has no chosen source ("offline right now") and an unavailable card, while local Dune still chooses and streams. Home still renders.
7. **Leak scan:** none of alice's responses contain the federation token, `Authorization`/`Bearer`/`api_token`, either Home's data folder, or B's address.

This is a **single-machine rehearsal**. It is not physical deployment qualification: there was no second physical Home, no real LAN/WAN/VPN path, no TLS between Homes, no native clients, and no real media decode in a browser.

## Defect found and fixed: the invite flow could not complete against a real Home
**Original defect.** `POST /api/v1/trusted-homes/accept-invite` verified the invite with the source Home (this worked), then called the source's health, capabilities and catalog endpoints **using the invite token**. Those endpoints accept only the source's Home-wide federation token, so the source answered 401 and acceptance returned 502. Every existing invite test stubbed `fetch`, so the mismatch was never exercised.

**Root cause.** The design conflated two things: an *invitation* (temporary authorisation to establish trust) and a *federation credential* (the established relationship's authentication). The invite was verified and consumed but never exchanged for anything that could authenticate later requests, and the only federation credential was one Home-wide token shared by every caller — so there was nothing per-relationship to issue.

**Correction.** Redeeming an invitation now creates a *relationship* with its own credential (see `docs/TRUSTED_HOME.md`):
- `/federation/invites/consume` atomically claims the invitation and creates a peer on the source (its row id is the connecting Home's node id) with a fresh 256-bit credential, stored on the source only as a hash and returned once.
- The federation authentication hook accepts the legacy Home-wide token (unchanged) **or** a relationship credential. A relationship credential binds the request to its peer: a conflicting `X-Caller-Node-Id` is refused, and progress routes attribute to the bound peer (previously a self-asserted header).
- The viewer stores the credential in the existing encrypted credential column; the invitation token is never stored.
- Revocation: pending invitations can be revoked; an established relationship is revoked from `Connected Homes` (credential hash cleared, row kept for visibility); disconnecting on the viewer asks the source to end it. Invitation expiry/revocation never affects an established relationship.
- Lost responses are recoverable once, by the same redeemer, within 10 minutes, until the credential is first used (a new credential replaces the lost one).
- Migration `0023_invite_relationship_credentials` (additive; audit table rebuilt with its rows copied) — tested against a populated database.
- New audit events: invite created / redeemed / denied / revoked, relationship established / revoked, credential renewed — reason codes only, never tokens, hashes, addresses or headers.

**Qualification.** `tests/trustedHomeInviteJourney.test.ts` pairs two independent servers over real HTTP using only invitations and walks the full journey (including revocation); `tests/trustedHomeInviteAdversarial.test.ts` covers expiry, revocation, replay, concurrency, lost response, impersonation, credential scope, failed pairing and leakage. The release gate now runs both (`invite_pairing_real_http`). The earlier manual-token journey below is retained as a backward-compatibility regression. **These are SIMULATED multi-instance (one machine) — not physical deployment qualification.**

## Tests
- `tests/unifiedHome.test.ts` (10): equivalence rules (title+year, TMDB id, no merge across year, kind or unknown year, same-Home split, permission-bounded); source choice (local beats a higher-resolution remote copy, fallback to remote when the local file is missing, never offline/error/unknown/unsupported, can-view-but-not-play omitted, 404 outside permissions); recommendations skip copies of seen titles; `/files` path stripping.
- `tests/unifiedHomeJourney.test.ts` (8): the simulated two-Home journey above.
- `SourcesNotice.test.tsx` (5): remote link, explicit resume only (and not over own progress), nothing-plays reason, "Also on" tile, and the drawer opening and closing on Escape and on navigation.

## Limitations
- Equivalence needs a TMDB id or a year; untitled or yearless items stay separate (by design).
- Search `total` counts matches before unification, so it can be slightly higher than the number of cards.
- Source state is the last known state; a Home that went down since its last check shows as online until the next check or sync. Playback then fails safely with the existing unavailable and retry UI.
- Only one Trusted Home copy is chosen; there is no automatic failover between several Trusted Homes during playback.
- The drawer does not trap focus.
