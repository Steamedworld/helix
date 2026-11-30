# Trusted Home

A Trusted Home is another Helix instance that you have explicitly connected to your own. Once connected, you can browse and play media from its libraries, and optionally sync watch progress in both directions.

## Concept

Each Helix installation is a "Home". Homes are private by default — they do not advertise themselves and do not accept incoming connections unless you explicitly generate an invite. The bilateral trust model means both admins must agree to every capability before it is active.

## Connection setup

The normal path is **Create invitation → Share invitation → Accept invitation → Connected Home**:

1. Admin A (the source Home) opens `Trusted Homes → This Home → Generate invite` and sends the compact invite string to Admin B out-of-band.
2. Admin B (the viewing Home) opens `Trusted Homes → Connect using invite` and pastes it.
3. B's server verifies the invitation with A (this changes nothing), then **redeems** it. A validates the invitation, atomically marks it used, creates a relationship for B and issues a credential **for that relationship only**.
4. B stores the credential encrypted (the same protected storage as every other Trusted Home credential), then checks health and capabilities with it and optionally syncs the catalog.

Neither admin ever sees or copies a credential, and A's Home-wide federation token is never involved or disclosed. After connecting, Admin B must explicitly grant their users access to A's libraries with `Manage Access` — pairing alone gives no member access to anything.

### Manual token pairing (advanced / recovery)

Generating A's Home-wide token (`Trusted Homes → This Home → Federation token`) and adding A on B with `Add Trusted Home` still works exactly as before and is the fallback if an invitation cannot be used. A Home-wide token is shared by every Home that uses it and cannot be revoked per Home; prefer invitations.

## Invitation and relationship lifecycle

An invitation is *temporary authorisation to establish trust*. A relationship is *the established trust* and has its own credential. They are deliberately separate.

| Invitation state | Meaning |
|---|---|
| Pending | Unused, unexpired, not revoked. Single-use. |
| Accepted | Redeemed. Further attempts are refused. |
| Expired | Past its expiry. Cannot be accepted. |
| Revoked | Revoked while pending. Cannot be accepted. |

| Relationship state (on the source Home) | Meaning |
|---|---|
| Connection established (not used yet) | Credential issued; first authenticated request not seen yet. |
| Connection established | Credential in use. |
| Connection unavailable | The Home is currently unreachable (viewer side). |
| Connection revoked | Credential no longer authenticates. A new invitation is needed to reconnect. |

Key rules:

- **Single-use and atomic.** Redemption is one database transaction. Of any number of simultaneous redemptions exactly one succeeds; a redemption that fails part-way (for example, the connecting Home is already connected) leaves the invitation unused and creates nothing.
- **Verification grants nothing.** The invitation token is accepted only by the verify and redeem endpoints. It cannot read the catalog, play media, send progress or reach any admin function.
- **The credential is bound to its relationship.** It is 256 random bits, stored on the source only as a SHA-256 hash, returned exactly once. The source identifies the caller from the credential — a request that claims to be another Home is refused — so one Trusted Home cannot impersonate another. Existing authorisation is unchanged: `can_view`/`can_play` grants, bilateral progress opt-in, optional per-user identity, the playback proxy rules and SSRF protections all still apply.
- **Lost response.** If the response to a redemption is lost, accepting the *same* invitation again from the *same* Home recovers: the source issues a **new** credential (the lost one is invalidated; a hash can never be turned back into a credential). Recovery needs the invitation token plus the redeemer's own proof, works only within 10 minutes of redemption, at most 3 times, and only until the credential has been used once. Anyone else replaying the invitation is refused.
- **An invitation's lifetime never ends a relationship.** Expiry, or revoking an already-accepted invitation, has no effect on the connection it created (the Revoke action only applies to pending invitations).

### Revocation

| To… | Do this | Effect |
|---|---|---|
| Stop an unused invitation | Revoke it in the invite list | It can no longer be accepted. |
| End a Home's access to yours | `Connected Homes → Revoke connection` | Its credential stops authenticating **immediately** (catalog, playback intents, progress). Nothing is deleted from your Home; it must be re-invited to reconnect. Streams already signed for a few minutes may finish. |
| End your connection to another Home | `Disconnect Trusted Home` | Removes its catalog from your Home and asks that Home to end the relationship, so the credential is not left valid there. |

Queued progress that was waiting on a revoked connection is abandoned with an authentication failure, never silently applied. If revoking is needed while the other Home is unreachable, revoke on the source — the source decides.

## Source-controlled sharing (Wave III)

A new invitation-based relationship **shares nothing**. After pairing, the source Home's admin chooses which libraries that Home may browse or play under `Connected Homes → Manage sharing`. Removing a library stops access immediately and the other Home's imported listing disappears when it next syncs. Manual Home-wide-token pairing is unchanged and unscoped. Full model, enforcement table and migration path: [docs/wave-iii/SHARING.md](wave-iii/SHARING.md).

## Credential lifecycle (Wave III)

Rotate a connection's credential from `Connected Homes` (*Rotate credential*); disconnects whose other Home was unreachable are listed under *Disconnects awaiting confirmation* and retried automatically. Protocol, interruption cases and limits: [docs/wave-iii/CREDENTIAL_LIFECYCLE.md](wave-iii/CREDENTIAL_LIFECYCLE.md).

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| "This invite has expired / was revoked / has already been used" | Create a new invitation. |
| "Cannot reach the other Home" | Check the invite's address (`BASE_URL` on the source) is reachable from this Home, and that the source is online. Nothing was created. |
| "The other Home did not complete the connection" | The redemption response may have been lost. Wait a moment and accept **the same invite** again (works for 10 minutes); otherwise create a new invite. |
| Connected, but "could not be reached just now" | The relationship exists. Use *Test connection* once the Home is reachable. |
| A connected Home shows as unavailable after the other side revoked | Ask its admin for a new invitation. |

## Operator deployment checklist (invitations)

1. [ ] `BASE_URL` on each Home is a LAN, VPN or HTTPS reverse-proxy address the other Home can reach (a loopback address produces a warning).
2. [ ] Create the invitation on the source, accept it on the viewer; confirm *Connection established* on both sides.
3. [ ] Confirm members of the viewing Home cannot see the new Home's libraries until `Manage Access` grants exist.
4. [ ] Revoke the connection from the source and confirm the viewer shows *unavailable* and no playback starts.
5. [ ] Include the database in your backup (see below) before upgrading to the release that adds migration 0023.

## Invite flow

- Invites are single-use. After Admin B connects, the invite is consumed and cannot be reused.
- Invites can carry an optional label and expiry date.
- Revoke unused invites immediately if leaked.

## Bilateral trust model

Every federation capability requires explicit opt-in on both sides:

| Capability | Source Home must enable | Viewer Home must enable |
|---|---|---|
| Catalog sync | (automatic after connect) | (automatic after connect) |
| Progress push | `allow_progress_receive` | `allow_progress_push` |
| Remote playback | `BASE_URL` configured | Proxy or direct mode |

There is no way for one home to pull capabilities from another without that other home's explicit opt-in.

## Per-user viewer identity

By default, watch progress pushed to a source home is stored under a **per-node aggregate** identity: everyone on the viewer home shares one resume point per item at the source. Per-user viewer identity is an optional upgrade so two people sharing a viewer home keep separate remote resume points.

Key properties:

- **Off by default, admin-only, bilateral.** Each side sets `allow_progress_user_identity` for the connection. Per-user mode is used only when **both** homes have opted in.
- **No identifying data leaves the home.** The viewer home derives a stable opaque hash, `HMAC(secret, localNodeId + userId)`, truncated to 32 hex chars. Actual user IDs, names, and emails are never sent. The source stores only the bare hash and cannot reverse it (it lacks the key).
- **Transport is server-to-server only.** Push carries the hash in the federation PUT body; read carries it in `X-Viewer-Identity-*` federation headers (never a URL query parameter). The browser never receives the federation token or the hash.
- **One-sided opt-in downgrades safely.** If only one side has opted in, the push is stored in node-aggregate mode and a `per_user_identity_downgraded` audit event is recorded (no hash). A per-user *read* with no matching row returns `available: false` — it never falls back to another household member's aggregate position.
- **Affects future progress only.** Enabling per-user identity does not relabel previously stored node-mode rows. Rotating `TRUSTED_HOME_VIEWER_IDENTITY_SECRET` resets continuity and orphans prior per-user rows on the source (opaque, never reversible).

Enable it per connection under `Trusted Homes → <home> → Progress sync → Use per-user progress identity` (visible once progress push is enabled and the peer advertises support).

## Release candidate gate

Before shipping a Trusted Home release, run the consolidated readiness gate:

```bash
pnpm --filter @helix/backend release-check:trusted-home          # full gates
pnpm --filter @helix/backend release-check:trusted-home --quick  # in-process only (smoke + docs scan)
```

It prints the operator release checklist and runs safe gates, exiting non-zero if any fails:

- **smoke_harness** — the in-process federation smoke harness (above).
- **docs_no_leak_scan** — static scan of `docs/*.md` for accidental secrets, bearer tokens, credentialed URLs, hash-like hex runs, or absolute user paths.
- **typecheck / lint / build / backend_tests / frontend_tests** — the workspace gates (full mode only).
- **source_sharing_real_http** — three independent servers: pairing shares nothing, every federation surface enforces the source's per-library policy, revocation propagates through sync and search (full mode only).
- **multi_home_playback** — five independent servers: live source health, equivalence (different cuts excluded), bounded automatic failover, circuit breaker, recovery offered back, no progress overwrite (full mode only).
- **media_compatibility** — decision matrix invariants, HDR tone-mapping and PGS burn-in run through real ffmpeg (software encoder), per-viewer transcode cap (full mode only; GPU paths are never exercised).
- **native_api_contract** — every route classified; anonymous probes of all non-public routes; admin routes refuse ordinary users; the written native inventory lists every route (full mode only).
- **browser_qualification** — real headless Chromium against a real Home: axe scan, keyboard, real playback, failover prompt after a real playback error, TV/tablet/phone layouts. Reported **NOT_RUN** (not passed) when Playwright/Chromium is unavailable. Multi-Home failover in a browser is not covered (full mode only).
- **credential_lifecycle_real_http** — rotation (interrupted, replayed, concurrent, unauthorised), source revocation, deferred viewer disconnect, in-flight stream cut-off (full mode only).
- **captured_log_leakage** — captures Fastify, service and console log output across the security-sensitive flows and asserts no secret appears (full mode only).
- **invite_pairing_real_http** — pairs two independent Helix servers over real HTTP using only the invitation flow, then exercises authentication, library isolation, playback proxy, progress sync, outage and revocation, plus the adversarial invitation regressions (full mode only).

Gate output is a safe per-gate pass/fail summary only — it never echoes raw child output, secrets, tokens, viewer hashes, URLs, or paths. The recommended release process: take a pre-upgrade backup, run the full gate, review admin diagnostics, then deploy. For the next step after a green gate, rehearse on two real Homes (see the manual checklist below).

## Automated smoke harness

For a fast, deterministic, local-first sanity check of the federation stack (no real network, no secrets, no second machine required):

```bash
pnpm --filter @helix/backend smoke:trusted-home
```

It boots one in-process Home against a temporary SQLite database, drives the real federation/source routes, and uses a stubbed source for the viewer-side proxy read. It prints a machine-readable JSON report plus a `✓/✗` line per check and exits non-zero if any check fails. Covered checks: readiness/health, federation token issuance, source-side progress write (node mode), per-user bilateral push + read, one-sided downgrade (push stored node-mode; user read returns `available:false` with no aggregate fallback), audit event creation, viewer-side proxy read + resume suggestion, diagnostics structure, and a no-leak scan over every federation/diagnostics/viewer response (federation token, viewer identity hash, secret, user ID, raw URL, and filesystem path must not appear). The same harness runs in CI via `tests/trustedHomeSmoke.test.ts`.

The manual two-home checklist below remains the authoritative pre-production validation across two real Homes (it covers catalog visibility, real proxy playback, and signed refresh behavior that the single-process harness cannot fully exercise).

## Deployment smoke checklist (two homes)

Run end-to-end after deploying or upgrading two connected homes (A = source with libraries, B = viewer). Each step should succeed before moving on.

1. [ ] **Connect:** On A, generate an invite; on B, connect with it. B shows the connection online; A lists B under Connected Homes as established.
2. [ ] **Sync health:** Admin diagnostics on B show `trustedHomeSync` healthy (not degraded/stale) for A.
3. [ ] **Remote catalog:** A's library items appear in B's catalog after access is granted via `Manage Access`.
4. [ ] **Proxy playback:** A remote item plays in B's browser via proxy. The browser never contacts A directly and never receives a federation token.
5. [ ] **Signed refresh:** During playback the player refreshes its `?rt=` token before expiry (default 3 min) without interruption; the refresh token is scoped to that node + media item.
6. [ ] **Write local progress:** Watch part of a remote item on B; local watch state records a position.
7. [ ] **Push enqueues:** B's progress outbox shows the push enqueued (status `pending`).
8. [ ] **Outbox sync/abandon:** With A reachable, the job transitions to `synced`. With A unreachable, it retries up to `PROGRESS_OUTBOX_MAX_ATTEMPTS` then `abandoned` — no user-facing error, a safe audit event is recorded.
9. [ ] **Source read:** A's `remote-progress` read returns the pushed position for B's caller node.
10. [ ] **Resume suggestion:** Reloading the item on B surfaces a "Use remote position" suggestion (never an automatic overwrite).
11. [ ] **Enable per-user identity on both:** Toggle `allow_progress_user_identity` on for the connection on both A and B.
12. [ ] **Two users separate:** Two different users on B watching the same item produce two distinct remote resume points at A (verify each user only sees their own).
13. [ ] **One-sided downgrade:** Disable per-user identity on A only. New pushes from B downgrade to node mode; a per-user read returns `available: false` (no aggregate fallback). A `per_user_identity_downgraded` audit event appears.
14. [ ] **Audit + pruning:** Audit events appear in the Trusted Home activity panel; retention/prune-cutoff/last-cleanup diagnostics render correctly.
15. [ ] **No leakage:** Inspect browser network responses and admin API output — confirm no federation token, viewer identity hash, raw remote URL, filesystem path, request header, raw upstream error, stack trace, user ID, username, or email appears anywhere.

## Backup and restore

Federation state lives in the SQLite database. The tables that matter operationally:

| Table | Holds | Importance | Safe to lose? |
|---|---|---|---|
| `nodes` | Trusted node records, encrypted viewer-side credentials, and source-side relationship credential hashes (`federation_token_hash`) | **Critical** — losing it breaks every connection and requires re-inviting | No — back up |
| `remote_watch_progress` | Progress stored at a source home (node-mode + per-user opaque hashes) | Valuable — losing it loses cross-home resume points | Tolerable loss (resume points only) |
| `federated_progress_outbox` | Pending/in-flight progress pushes from this home | Transient — bounded-retry queue | Yes — safe to lose (see stale note) |

### Progress data retention (automatic pruning)

A background pruner (startup, then daily — same style as the audit/tombstone pruners) bounds long-term growth of the progress tables:

- **Outbox:** only **terminal** rows are pruned — `synced` (delivered) and `abandoned` (gave up after max attempts) — older than `TRUSTED_HOME_PROGRESS_OUTBOX_RETENTION_DAYS` (default 30). `pending`, `in_progress`, and `failed` (retry-pending) jobs are **never** pruned, so no in-flight work is lost.
- **Remote progress:** `remote_watch_progress` rows older than `TRUSTED_HOME_REMOTE_PROGRESS_RETENTION_DAYS` (default 365), by `updated_at`. Recent progress is preserved. Pruning is purely time-based — it never interprets viewer identity hashes and never deletes by user, profile, or username.
- Pruning is best-effort and non-blocking; a failure is logged and retried on the next cycle. Aggregate state (cutoffs, last-prune time/count/status) is surfaced in `sync-diagnostics.progressRetention`.
| `trusted_home_audit_events` | Privacy-safe audit trail | Operational record only | Yes — safe to lose |

Guidance:

- **Must back up:** the whole SQLite database, primarily for `nodes` (federation credentials and connection state), **together with the data directory's encryption key** (`.helix_key`, or your `HELIX_ENCRYPTION_KEY`) — stored credentials cannot be decrypted without it. Take a backup before any upgrade.
- **Restoring an older backup rolls relationships back with it:** a relationship revoked after the backup becomes valid again, and relationships created after it are gone (the other Home must be re-invited). After a restore, review `Connected Homes` and revoke anything that should stay revoked.
- **Safe to lose:** the outbox and audit tables. Worst case is some progress pushes never deliver and audit history is shorter.
- **If the outbox is restored stale** (from an old backup): already-`synced` jobs may re-send. This is safe — the source applies newer-wins conflict rules and idempotency via `clientEventId`, so a stale re-push is ignored or overwritten by newer progress. No corruption, at most a redundant write.
- **If the viewer identity secret changes** between backup and restore: per-user resume points no longer match and prior per-user rows become orphan opaque hashes (they age out via retention). Node-aggregate progress is unaffected. Keep `TRUSTED_HOME_VIEWER_IDENTITY_SECRET` in your secret store alongside the DB backup.
- **Recommended pre-upgrade step:** stop the server (or quiesce writes), copy the SQLite DB file (and WAL/SHM if present) to durable storage, then upgrade. Record which secrets were in effect.

## Migration rollback notes (0017–0019, 0023)

These migrations are **additive** — they add tables and nullable/defaulted columns; none drop or rewrite existing data.

| Migration | Adds |
|---|---|
| `0017_progress_outbox` | `federated_progress_outbox` table |
| `0018_audit_events` | `trusted_home_audit_events` table (audit retention/pruning is config-driven, not schema) |
| `0019_per_user_viewer_identity` | `nodes.allow_progress_user_identity`, `remote_watch_progress.viewer_identity_kind`, `federated_progress_outbox.viewer_identity_hash` |
| `0023_invite_relationship_credentials` | `nodes.pairing_origin`, `credential_issued_at`, `credential_confirmed_at`, `relationship_revoked_at`, `redemption_recoveries`; `trusted_home_invites.redeemed_node_id`, `redemption_proof_hash`; an index on `nodes.federation_token_hash`. The audit table is rebuilt (rows copied) so its action list can include the lifecycle events. |

Rollback guidance:

- **Code rollback with a migrated DB is safe.** The schema additions are backward-tolerant: older code ignores the extra tables and columns (added columns are nullable or defaulted, consistent with how this project applies migrations). You do **not** need to drop anything to run a prior build.
- **Destructive rollback (dropping the tables/columns) is not recommended without a backup.** It permanently discards queued pushes, audit history, and per-user identity state.
- **Per-user rows persist as opaque hashes** after a code rollback. Older code simply treats all stored progress as node-mode; the extra `viewer_identity_kind`/hash data is inert until per-user-aware code runs again.
- **Node-mode fallback remains safe** at every step: with per-user code disabled or rolled back, progress sync continues in node-aggregate mode with no data loss and no errors.

## Disconnecting

Disconnecting a Trusted Home removes its synced catalog and all user access grants from your home. It does not affect media on the remote home. The remote home retains its copy of any synced catalog data from your home; the admin of the remote home must disconnect from their side to remove it.
