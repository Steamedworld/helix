# Wave III — Phase 2: Relationship credentials and security lifecycle

See `CREDENTIAL_LIFECYCLE.md` for the protocol, states and limits.

## Confirmed defects repaired
1. **Signed stream and artwork tokens were written to request logs** in the query string (found by the new captured-log test; a mutation reintroducing it fails 3 tests).
2. A viewer-side disconnect swallowed a failed remote revocation and reported success. It is now `pending` with bounded retry and visible state.
3. A relationship could not be rotated; an interrupted rotation had no recovery design.
4. In-flight transfers continued after a grant or relationship was withdrawn.
5. `console.warn` in catalog sync bypassed the redacting logger.

## Implemented
Migration `0025_credential_lifecycle` (additive; audit table rebuilt with rows copied), `credentialLifecycle.ts` (rotation, deferred revocation, worker), `activeStreams.ts`, rotation endpoints, `POST /nodes/:id/rotate-credential`, `GET/POST /nodes/pending-revocations`, `credentialState` labels, `relationships` aggregate in `/admin/sync-diagnostics`, swappable redacting logger and request-log URL redaction, UI (`CredentialControls`, `PendingRevocations`).

## Tests added
- `credentialLifecycle.test.ts` (17, real HTTP, three instances): rotation, unauthorised callers, lost proposal, resume after crash, lost confirmation, replay, concurrency, unreachable source, stale rotations, source revocation, signed URL after revocation, in-flight transfer cut, deferred revocation (pending → confirmed, abandoned), diagnostics, audit.
- `logLeakage.test.ts` (12): captured Fastify/service/console output across invitation, verification, redemption, recovery, rotation, auth failures, progress sync, playback failure, revocation, with 15+ canary/real secrets.
- Frontend `CredentialLifecycle.test.tsx` (7).

## Impact analysis
`recordAuditEvent` CRITICAL (vocabulary extension only), `revokeRelationship` additive (grant removal, stream termination), `sanitizeNode` response now excludes rotation internals (tested), `buildServer` gained an optional 5th parameter.

## Limitations
Credential theft allows rotation takeover (see above). Backup restore reinstates older relationship state. No source-initiated rotation; rotation is viewer-admin initiated.
