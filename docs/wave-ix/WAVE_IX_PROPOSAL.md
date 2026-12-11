# Wave IX — Intelligent Administration and Automation: proposal for owner review

Status: PROPOSAL ONLY. No implementation has started. Production NO_GO. Nothing here changes Cinema OS or any qualified Wave VIII behaviour.

## 1. Goal

Reduce what it takes to run a private Helix Home. Today the owner has to notice problems, read separate screens, and know which maintenance action to take. Wave IX adds one deterministic place that watches the Home, explains what is wrong in plain words, and offers safe, reviewable fixes.

Rules that never bend:

- Deterministic and local-first. Every finding comes from a rule over data the Home already holds. No network call, no model.
- AI stays optional. A Home with intelligence off gets the same findings and the same fixes. If a local model is on, it may only reword an explanation; it never creates a finding, picks a fix or runs anything.
- No autonomous destructive operation. Nothing that deletes, overwrites, revokes or moves user data runs without a named administrator approving that exact action, after a preview.
- Explainable. Every recommendation shows the facts it rests on, the rule that fired and what will change.

## 2. What exists today (inspected in this repository)

| Area | What is there | Gap |
| --- | --- | --- |
| Helix Control (web) | `ProductionControl.tsx`: Overview ("action needed" and status), Libraries (scan button), Devices, Playback, Intelligence, Activity. The screen itself lists five areas as "not yet available in this console" and sends the owner to the classic console. | No unified findings list, no history, no guidance beyond a few status lines. |
| Health | `GET /health` (server, version, node, aggregate trusted-home sync status via `syncHealthRollup`). `GET /admin/sync-diagnostics` (tombstones, per-node sync). Federation `/health`. | Point-in-time only; nothing explains causes or trends. |
| Library maintenance | Per-library scan, scan status and cancel (`routes/libraries.ts`), search index rebuild (`/admin/search/rebuild`), metadata enrichment queue with stats, retry and clear (`routes/enrichmentQueue.ts`), per-item metadata refresh and search (`routes/metadata.ts`). | No missing-file or duplicate detection report, no metadata-quality view, no scheduled integrity check. |
| Scheduled jobs | Trusted-home sync scheduler, audit/progress/tombstone pruners, credential lifecycle, progress outbox worker, enrichment queue, intelligence runtime (indexing under the governor). | Each job has its own logging; there is no single "what ran, what failed, what is overdue" view. |
| Playback | Capability qualification and probe (`/admin/playback/*`), playback engine, device repairs, revocation tests. | Failures surface as player errors; no "why did this fail and what do I do" for the administrator. |
| Storage | Disk numbers are only checked by the workstation tooling and the soak preflight. | The Home does not warn about low free space, growing database or WAL, or conversion cache size. |
| Backup and recovery | Upgrade rehearsal (`scripts/upgrade-rehearsal.ts`) proves "copy the Home folders, upgrade, restore" works. Documents in `docs/wave-vi` and `docs/PRODUCTION_CONFIG.md`. Sensitive-file permissions are enforced by the metadata export tool. | No in-product backup status, no "last good backup" signal, no restore check. |
| Intelligence ops | Admin status, settings, hardware profiles, reindex, candidate activation and rollback, provider test, governor (baseline) and its shadow proposal. | Governor decisions are not visible to the owner in plain words. |

## 3. Proposed architecture (small, additive)

One new backend module, `services/admin/`, with four parts. It reads existing tables and services; it writes only its own tables.

1. **Probes.** Pure, read-only functions, each returning facts with a timestamp: storage (free space on the data and library volumes, database and WAL size, cache size), library (missing files, unreadable files, items without artwork or year, duplicate candidates, long-unmatched items), jobs (last run, last success, overdue), federation (per-peer last sync, error class, certificate or credential expiry), playback (recent failures by cause and device class), backup (age and checksum of the newest backup the owner registers), intelligence (index age, governor holds by reason).
2. **Rules.** A fixed table of rules mapping facts to findings: id, severity (`info`, `attention`, `action`), a plain explanation template, the evidence shown, and the fixes allowed. Rules are code, versioned and unit-tested; thresholds are visible settings with safe defaults. Same facts always give the same findings.
3. **Findings ledger.** Table `admin_findings` (rule id, subject, first seen, last seen, status: open, acknowledged, snoozed, resolved) and `admin_actions` (what was proposed, previewed, approved by whom and when, result). Findings dedupe by rule and subject, so the owner sees one line per problem, not a stream.
4. **Maintenance actions.** A closed list. Each action has a `preview()` that reports exactly what it would touch and a `run()` that is only reachable with an approval token created from that preview.

Delivery surface: an "Attention" section at the top of Helix Control Overview (replacing the ad-hoc "action needed" list), a Findings view with history, and one admin API (`/admin/health/findings`, `/admin/health/actions/:id/preview`, `/approve`). Phone and tablet get a read-only summary and notification of `action` findings; changes stay on the web console in this wave.

### Action classes

| Class | Examples | How it runs |
| --- | --- | --- |
| Read-only checks | Re-run a probe, verify a backup checksum, compare library files with the catalogue. | Automatic, on a schedule, bounded and low priority. |
| Reversible, non-destructive | Rescan a library, rebuild the search index, retry failed enrichment, refresh one item's metadata, re-queue indexing. | One-click, administrator initiated. May be scheduled only if the owner turns that on per action. |
| Destructive or hard to undo | Delete a duplicate, remove a missing item from the catalogue, prune audit or cache data, revoke a credential, restore a backup. | Preview, a typed confirmation, a record in `admin_actions`, and never scheduled. Items are moved to a recoverable "held for removal" state first where the data model allows. |

## 4. Priorities and phases

Phase order follows the owner's list; each phase ships a usable slice.

- **IX-A Proactive health.** Probe and rule framework, ledger, Overview "Attention" section, job history. Findings: overdue or failing jobs, stalled scan, enrichment backlog, index age.
- **IX-B Storage intelligence.** Free space and growth (days to full from a seven-day trend), database and WAL size, conversion cache size. Fixes: clear the conversion cache (reversible), checkpoint the WAL, prune old audit rows through the existing pruners.
- **IX-C Library integrity and metadata quality.** Missing and unreadable files, orphaned catalogue rows, duplicates, items with no artwork, year or genre (which also feeds exclusion and search quality), long-unmatched items. Fixes: rescan, refresh metadata, hold for removal.
- **IX-D Backup and recovery.** The owner registers where backups go; the Home records their age, size and checksum, flags "no backup in N days" and "backup does not verify", and offers a restore rehearsal into a throw-away folder (the existing upgrade-rehearsal method). The Home never writes outside the folders the owner names.
- **IX-E Federation and playback troubleshooting.** Per-peer diagnosis with causes (expired credential, clock skew, unreachable, permission change) from the existing sync error classifier; per-failure playback explanation from capability data (codec not supported, transcode refused, source offline, token expired) with the next step.
- **IX-F Safe maintenance automation.** Owner-enabled schedules for the reversible class only, with a maintenance window and the governor's rules (never during playback or conversion, never under memory pressure), plus a weekly digest of what was found and done.

## 5. Safety and privacy

- All new endpoints are administrator-only and read the member-visible scope rules that already exist; findings never include media titles from libraries an administrator view would not show in other screens, and never include credentials, tokens or file contents. File paths are shown only to administrators.
- Probes are bounded (row limits, time limits, one at a time, low CPU and I/O priority) and respect the governor.
- Approvals are bound to an action preview hash, so a changed target invalidates the approval.
- Everything is local: no telemetry, no external service, no download.
- Intelligence optional: tests run with intelligence off and on and assert identical findings.

## 6. Verification plan

Unit tests per rule and probe; contract tests for the admin API; a destructive-action suite proving nothing runs without a matching approval and that every such action is previewable and logged; permission tests (member cannot read findings); scheduled-job bounds tests; web and native parity tests for the summary; the existing 40 release gates kept and extended; a rehearsal on throw-away Homes only. Real-library and Phoenix or Z8 work stay out of scope.

## 7. Out of scope

New models or semantic features, Cinema OS redesign, multi-user admin roles beyond the existing admin role, remote management from outside the Home, automatic updates, anything that edits media files.

## 8. Decisions needed from the owner

1. Approve the phase order IX-A to IX-F, or reorder (recommended: A, B, C, D, E, F).
2. Where backups should be registered (a folder on this host, an attached drive, both) and whether the Home may write backup archives itself or may only verify ones you make.
3. Whether the first slice (IX-A and IX-B) should include phone and tablet read-only summaries or web only.
4. Retention: how long findings and the action ledger are kept (recommended 180 days, configurable).
5. Whether "hold for removal" should be a new catalogue state (small schema change) or stay a report-only list in the first release.

## 9. Estimated shape

Backend: one module, two tables, roughly twenty rules and ten probes, eight maintenance actions. Frontend: one Overview section, one Findings view. Native: one read-only summary. Risk is low to moderate because every write path is closed, approved and logged. Implementation begins only after owner approval of this proposal.
