# Wave III — Phase 1: Source-controlled sharing and access sovereignty

See `SHARING.md` for the model and semantics.

## Confirmed defects repaired
1. The source exposed its **entire** local catalog to every paired Home (catalog, artwork, playback intent, stream, progress).
2. Full sync never reconciled absent items, so a viewer could not learn that an item had stopped being shared.
3. Tombstones carried no library, so deletions could not be limited to what a peer may see.
4. A stream URL issued to a Trusted Home could not be tied to its relationship.

## Implemented
Migration `0024_peer_library_grants` (additive; audit table rebuilt with rows copied), `services/federation/sharing.ts`, enforcement in `routes/federation.ts` and `routes/stream.ts`, scope reconciliation in `catalogSync.ts`, admin API in `routes/nodes.ts`, `SharingPanel` UI, 4 audit actions.

## Tests added
- Backend `tests/sourceSharing.test.ts` (21): three real HTTP Homes (source, granted Home, empty-policy Home) — pairing implies nothing, every surface denies identically to a nonexistent item, view vs play, byte-exact ranged streaming after grant, guessing ids, impersonation both ways, immediate revocation incl. an already-issued signed URL, sync removal + search, re-grant through an incremental sync, legacy token stays unscoped, local functionality unchanged, audit without credentials.
- Frontend `SharingPanel.test.tsx` (5).
- A deliberate mutation (access check always true) fails 9 of these tests.
- `trustedHomeInviteJourney.test.ts` updated: pairing now shares nothing until the source grants a library.

## Impact analysis (GitNexus CLI)
`recordAuditEvent` CRITICAL (15 dependents; change was an additive vocabulary extension only), `importCatalog` HIGH (3 dependents; additive reconciliation block, legacy sources unaffected because it only runs when the response carries `scope`), `authenticateFederationCredential` LOW (not modified).

## Limitations
- Legacy Home-wide-token peers remain unscoped until migrated (by design; documented).
- Per-item (below library) sharing is not supported.
- A viewer cannot be forced to delete data it already received.
