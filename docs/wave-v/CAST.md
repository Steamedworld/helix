# Helix Cast (Wave V, Phase 4)

## What ships: local-first TV handoff
A member's phone/tablet (the controller) hands the current title to the same member's own Android TV (the receiver).
The TV plays it with **its own device session**; no credentials, stream URLs or tokens travel in the handoff.

- Receiver opt-in: off by default, set on the TV (Account → "Play from my other devices"). Optional auto-accept, also off by default.
- Handoff: `POST /api/v1/cast/handoffs` → pending for 2 minutes. The TV shows "Play on this TV?" unless auto-accept is on.
- Commands (play/pause/seek) are delivered in the receiver's status response, ordered by `seq`.
- `return` hands back the confirmed position so the controller can resume.
- Revoking either device's session ends the handoff. A controller can only target receivers of the same member; library `can_play` is re-checked.
- Progress is written by the receiver under its own device lineage, using the Phase 2 revision protocol.

## Google Cast / external receivers: evaluation
Google Cast needs a registered Application ID, the Cast SDK and Google Play Services. None is available in this environment, and Helix must not require a Google service. Decision: no Cast SDK dependency in Wave V.
Foundation shipped: an external-grant endpoint issues a 10-minute, file-scoped, session-bound stream URL that a future receiver adapter (Google Cast, DLNA/UPnP, AirPlay) can consume. Security notes for such an adapter: URLs are bearer-like for 10 minutes, so use HTTPS or a trusted LAN only; revocation stops new requests but cannot recall delivered bytes.

## Qualification status
| Check | Status |
|---|---|
| Backend protocol (8 tests: opt-in, same-member only, expiry, decline, commands, return, revocation, permission re-check) | PASS |
| Kotlin controller/receiver core (5 JVM tests) | PASS |
| Real isolated Home with phone + TV sessions (1 test) | PASS |
| Phone and TV UI compile | PASS |
| Physical phone → physical Android TV handoff | NOT_RUN (no hardware) |
| Physical Chromecast / Google Cast | NOT_RUN (not implemented; no App ID) |
| Mock receivers are protocol tests only, not a qualified Chromecast | — |
