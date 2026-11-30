# Wave V Phase 2 — unified continuity and security hardening

## Playback authorization after device revocation
Signed stream tokens (`purpose: stream`) now optionally carry a **session binding** (`bk`: `d` native device session / `w` web session, `bid`: that session's row id). Every request made with a bound URL (`/media-files/:id/stream`, `/transcode`, `/subtitles/*`) re-checks that the session is still live (not revoked, not expired) and that the user is still enabled with `can_play` on the file's library.
- Revoking a device, logging out, admin revocation, refresh-replay revocation: **new** requests with previously issued URLs fail with 401 at once; range requests of a live session keep working.
- A revoked device cannot create playback sessions or refresh authorization (`playback-source`/`playback-decision` require a live bearer token; tested).
- Other household devices are unaffected (binding is per session).
- Withdrawing a library's `can_play` denies already-issued URLs (403).
- The session id appears only inside the token payload given to the session's own client; it is never logged (Wave III scrubs tokens from URLs).
- **Limits:** bytes already delivered cannot be recalled; an in-flight response for a local user runs to completion (Trusted Home transfers are already actively cut). Tokens issued before upgrade are unbound and valid until their normal expiry (≤ 4 h) — a one-time upgrade tail. Federation-caller tokens are unchanged (relationship re-check).
- Tests: `tests/playbackRevocation.test.ts` (mutation-checked: disabling the live check fails 2 tests).

## Web progress revisions
The web client now uses the same revision protocol as native (`frontend/src/api/watchstate.ts`): each progress write sends `base_revision` (learned from reads, or fetched before the first write — never a write from an unknown baseline). A 409 `progress_conflict` keeps the newer progress, **latches** the item (no further automatic writes, no network, no retry loop) and shows a banner: *Continue from <newer position>* (adopt) or *Keep my position here* (one explicit forced write). Mark-watched/restart/reset are deliberate and sent as `force`. Web tabs share one lineage ("web"), as on the server. Tests: frontend `api/watchstate.test.ts` (5), backend `tests/webNativeProgress.test.ts` (5, incl. simultaneous web/native writes).

## Native authentication review
Reviewed against the existing adversarial suite (`nativeAuth.test.ts`): concurrent refresh (compare-and-swap, one winner), replay detection (whole session revoked), device revocation, logout (single device), household switch, disabled-account refresh, log scrubbing. No new defects found beyond the stream-URL gap above. Android Keystore behaviour remains NOT_RUN (no device).

## Legacy Trusted Home migration
`GET /api/v1/nodes/legacy-migration` (admin, read-only): lists legacy (Home-wide token) peers with `needs_repairing → replacement_awaiting_first_use → replacement_verified_no_shares → replacement_verified`, a security warning, re-pairing guidance, and `canRetireNow` once every legacy peer has a verified replacement. It never changes or removes credentials; retirement remains the explicit, existing Home-wide token revoke (all legacy peers at once — per-peer retirement is not supported by the legacy model). Tests: `tests/legacyMigration.test.ts`.

## Not done in this phase
Non-zero browser source switch (scenario still NOT_RUN) and native Media3 failover on hardware.
