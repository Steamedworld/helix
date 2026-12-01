# Legacy credential retirement and upgrade qualification (Wave VI Phase 4)

## Retiring the Home-wide token
The Home-wide federation token is one shared credential: whoever holds it reaches every library on this Home and it cannot be limited or revoked per peer.

States (`GET /api/v1/nodes/legacy-migration`, admin): `not_needed` · `in_progress` · `ready_to_retire` · `retired_unverified` · `complete`.
`complete` is reached only after retirement AND a successful check that the old token no longer authenticates. A report alone never completes anything.

1. Re-pair each legacy peer with a scoped invitation; share only the libraries meant for it; let the peer use it once (`replacement_verified`). Each legacy peer's report row explains its effective access ("every library on this Home").
2. `POST /nodes/legacy-migration/retire {confirm: true, acknowledgeUnmigrated: [nodeId…]}`. Refused (400) without `confirm`; refused (409 `unmigrated_peers`, with the list) while any legacy peer lacks a verified replacement unless each is acknowledged by id. Existing installs are never invalidated silently.
3. `POST /nodes/legacy-migration/verify-retired {token}` with the old raw token. The token is compared only (never stored or logged); a durable record in `legacy_retirements` (migration 0033, counts and times only) marks it verified.
Scoped relationship credentials, catalog and playback access keep working throughout (tested over real HTTP). Library grants are never added automatically.

Tests: `tests/legacyRetirement.test.ts` (two real HTTP Homes; old token 200 before, 401 after; scoped sync works before and after).

## Upgrade qualification
`tests/migrationUpgrade.test.ts` builds a database with the exact migrations each wave shipped (Wave III = 0026, Wave IV = 0029, Wave V = 0031; files 0000-0031 are unchanged since Wave V), fills every table that existed with representative rows (users, library permissions, watch history with revisions, Trusted Home scoped and legacy peers, audit events, device sessions, download leases), upgrades to the current schema and checks: no row lost, values preserved, `can_download` off for pre-existing grants, new tables present and empty, `PRAGMA integrity_check` ok, `foreign_key_check` empty, idempotent re-run, and a `VACUUM INTO` backup that restores and boots the server.
Limits: these are synthetic fixtures built from the shipped migrations, not copies of the owner's preserved databases (not available in this environment). Nothing here touches a real Home. Run the same procedure on a copy of a real Home database before any staging upgrade.
Migration numbering: 0029 exists once (Wave IV); Wave V added 0030-0031; Wave VI adds 0032 (download artifacts) and 0033 (legacy retirements). All additive.
