# Staging upgrade rehearsal

Automated evidence (PASS, backend): `tests/migrationUpgrade.test.ts` upgrades populated Wave III/IV/V-shaped databases through migrations 0024–0033, keeps every row, adds new tables empty, and round-trips backup/restore.

Scripted rehearsal on throw-away Homes over real HTTP (`packages/backend/scripts/upgrade-rehearsal.ts`), 2026-12-01: **PASS**.
Seeded on Wave V (`a675e0d2`): two Homes with an invited Trusted Home relationship and a play grant, a member, a library, phone and TV device sessions, TV receiver on, watch progress, a download lease. Homes stopped, folders copied as the backup.
Upgraded with the integration build (`c24b7078`): 13 of 13 checks (starts and migrates; row counts and SQLite integrity on both Homes; member sign-in; existing refresh token; library, progress, receiver setting; the earlier lease serves byte-identical media; relationship still syncs).
Restored the backup and started Wave V on it: 13 of 13.
Not covered: your real data, TLS, a second physical machine, the web UI.

Manual rehearsal on a **copy** of a real Home (never the live one; NOT_RUN until the owner performs it):
1. Stop the Home; copy the data directory (`cp -a data data.rehearsal`).
2. Start the new build against the copy on a different port.
3. Confirm: sign-in, library list, Continue Watching, a play, a download lease, a Trusted Home connection (if any).
4. Check `GET /api/v1/nodes/legacy-migration` for remaining Home-wide credentials.
5. Roll back by stopping and discarding the copy. Migrations are additive; there is no destructive step.
