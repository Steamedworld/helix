# IX-E Trusted Home and playback diagnostics (commit 18e66660)

Evidence-only: the peers probe reads existing federation records (status, ages, error codes with redacted messages, sync mode, revocation backlog, credential and rotation state, outbox, grants, tombstones, audit denials, clock evidence) and the playback probe reads session, conversion and device records and a cached codec census. Fifteen deterministic rules (`homes.*`, `playback.*`). Diagnostics are redacted: URLs, authorization values, key=value secrets and long tokens never appear. Helix never changes a relationship, credential or grant by itself.

* Tests: `adminFederation.test.ts`. Gate: `admin_probes_findings`.
* Not shown: behaviour against real peers or a real network.
