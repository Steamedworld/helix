# Relationship credential lifecycle

A relationship credential is a 256-bit random value issued when an invitation is redeemed. The source stores only its SHA-256 hash; the viewer stores it encrypted. It authenticates exactly one relationship. The Home-wide token is never involved.

## States (safe labels shown to operators)

| Label | Meaning |
|---|---|
| Connection credential active | Normal. |
| Credential rotation in progress | A replacement was issued but not yet confirmed. The old credential still works. |
| Credential rotation failed | The attempt did not complete. The existing credential was not changed. |
| Connection revoked | Source revoked the relationship (credential cleared, all grants removed). |
| Credential rejected by the other Home | This Home's credential no longer authenticates at the source (revoked or rotated away elsewhere). |
| Legacy Home-wide token | Manual pairing: shared token, no per-Home rotation or scoping. |
| Disconnect awaiting confirmation | Shown in *Disconnects awaiting confirmation* (the Home row is already gone). |

## Rotation (viewer admin: *Rotate credential*)

Two phases, recovery-safe. The old credential is never invalidated before the new one has been proven.

1. Viewer → source `POST /federation/relationship/rotate` (current credential). The source stores a **proposed** hash with a 15-minute expiry and returns the proposal once (`Cache-Control: no-store`). The current credential is unchanged.
2. The viewer stores the proposal **encrypted** (`pending_token_encrypted`, state `in_progress`) *before* using it.
3. Viewer → source `POST /federation/relationship/rotate/confirm` presenting the proposal. In one conditional UPDATE the source makes the proposal the credential and the old one stops authenticating. The proposal authenticates nothing else, before or after.
4. Only after a successful confirmation the viewer switches `api_token_encrypted` (single UPDATE) and clears the pending value.

| Interruption | Outcome |
|---|---|
| Source unreachable at step 1 | Nothing changed; state "rotation failed". Retry later. |
| Crash/lost response after step 2, source not yet confirmed | Old credential works for the rest of the window. Re-running (or the background worker) confirms the stored proposal. |
| Source confirmed, response lost (viewer still holds the old, now dead, credential) | Re-running confirms again — idempotent for 15 minutes — and the viewer activates the stored credential. |
| Window (15 min) passes unconfirmed | Source discards the proposal; the old credential stays in force; the viewer flags "rotation failed". |
| Two proposals race | Last proposal wins; confirming the other is refused (401). Exactly one credential works. |
| Replay of a confirmation | Idempotent only inside the window and only with the active credential; a superseded credential never works. |

Bounded transition window: **15 minutes** (`ROTATION_WINDOW_MS`). Both the old credential and the unconfirmed proposal exist only inside it.

Residual risk (documented): whoever holds a valid relationship credential can start and confirm a rotation, which would lock the legitimate viewer out (it would then show "Credential rejected"). Rotation is audited on the source; revoke and re-invite to recover. Rotation does not weaken this: a stolen credential already had full relationship access.

## Revocation

| Case | Behaviour |
|---|---|
| Source revokes | Credential cleared, grants removed, in-flight transfers ended, pending rotation forgotten. All federation requests (catalog, intent, stream, progress, rotate, confirm) return 401. The viewer's next sync shows "Credential rejected". Queued progress for that Home is abandoned with an auth failure. |
| Viewer disconnects, source reachable | Source is told (`DELETE /federation/relationship`); response says `remoteRevocation: "confirmed"`. |
| Viewer disconnects, source unreachable | Response says `remoteRevocation: "pending"`. The credential (encrypted) is queued in `pending_remote_revocations` and retried with backoff 1 min, 5 min, 30 min, 2 h, 6 h, 12 h, 24 h, then **abandoned**: the row stays visible, the credential is wiped, and the UI says it may still be valid at the other Home. A 401 from the source counts as confirmed (the credential is already dead there). Manual *Retry now* is available. |
| Reconnect with a revoked credential | Refused at every endpoint. A new invitation is the only way back. |

## Playback after revocation

Signed stream URLs issued to a scoped Home name the relationship. Every request re-checks that the relationship is not revoked and the library still has `can_play`, so **new requests are denied at once**, including ones using a URL issued earlier and a refresh/intent. Token scope and lifetime are unchanged. In-flight transfers are tracked per relationship and ended when a grant is withdrawn or the relationship revoked; the client sees a truncated response. Limits: a transfer cannot be recalled after bytes were delivered, and tracking is per process (after a restart there are no transfers to end).

## Backup restoration

Restoring an older database restores that older relationship state: a relationship revoked after the backup becomes valid again, and rotated credentials revert. After any restore the operator should rotate or revoke the relationships of concern and review *Connected Homes*. This cannot be prevented by software on the restored Home.

## Logs

Request logs redact secret-bearing query parameters (signed stream/artwork tokens, invitation material), serialise no request headers, and the process logger redacts credential-named fields. Verified by `tests/logLeakage.test.ts`, which captures Fastify, service and console/stdout output at trace level.
