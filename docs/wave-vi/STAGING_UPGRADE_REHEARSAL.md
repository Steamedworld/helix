# Staging upgrade rehearsal

Automated evidence (PASS, backend): `tests/migrationUpgrade.test.ts` upgrades populated Wave III/IV/V-shaped databases through migrations 0024–0033, keeps every row, adds new tables empty, and round-trips backup/restore.

Manual rehearsal on a **copy** (never the live Home; NOT_RUN until the owner performs it):
1. Stop the Home; copy the data directory (`cp -a data data.rehearsal`).
2. Start the new build against the copy on a different port.
3. Confirm: sign-in, library list, Continue Watching, a play, a download lease, a Trusted Home connection (if any).
4. Check `GET /api/v1/nodes/legacy-migration` for remaining Home-wide credentials.
5. Roll back by stopping and discarding the copy. Migrations are additive; there is no destructive step.
