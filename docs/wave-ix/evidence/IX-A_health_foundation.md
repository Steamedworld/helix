# IX-A Health foundation (commit fbfd8664)

Probes observe, rules conclude, the ledger remembers. Probes read existing records only (no new external calls, no models). Rules are deterministic and versioned; a finding's area is derived from its rule id prefix. Unknown is never healthy: a probe that fails or is deferred never resolves a finding, and a finding whose subject could not be re-checked is marked unverified (last known).

* Registries are sealed after start-up; probes and rules register through one extensible interface (prerequisite from the owner's second message).
* Findings lifecycle: open, acknowledged, snoozed (max 90 days), resolved; acknowledging or snoozing never hides an unresolved problem from the counts.
* Retention (owner defaults): unresolved until resolved, resolved 180 days, action ledger 365 days, samples 30 days, trends 180 days.
* Routes: `GET /api/v1/admin/health/summary`, `/findings`, `/rules`, `/jobs`, lifecycle POSTs, `POST .../probes/run` (202, bounded, background).
* Tests: `adminHealth.test.ts`, `adminRegistry.test.ts`. Gate: `admin_probes_findings`.
* Limits: simulated Homes only; no claim about a real library or drive.
