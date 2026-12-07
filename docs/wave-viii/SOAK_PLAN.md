# Wave VIII-Q workstream F: 24-hour soak plan (PROPOSED, not started)

Status: **awaiting the owner's final host and resource confirmation.** Nothing in this plan has run. A shortened run will be reported as shortened, never as a 24-hour soak.

## Host
Proposed: **the owner's workstation** (i5-7500T, 4 cores, 31 GB RAM, SATA SSD), in the repository's gitignored `data/wave-viii-q/soak/`. It is the only authorised machine with the local e5-small runtime and the measured hardware the governor is sized for. Not Phoenix, not the HP Z8, no VM, no reboot or power-cycle. The machine must not sleep during the run, because sleep would invalidate the timeline. If it sleeps, the gap is recorded and the run is marked shortened.

Fallback: a cloud container could run the same harness but it is not a hardware analogue and can be reclaimed. It would be labelled "software soak, non-representative host".

## Resource limits (all applied to processes the soak starts; nothing else on the host is touched)
| Item | Limit |
|---|---|
| Priority | `nice -n 19` and `ionice -c3` (idle class) for every soak process |
| Memory | Home process capped with `--max-old-space-size=768`; embedding server 1 inference thread. If a per-user transient scope (`systemd-run --user --scope -p MemoryMax=2G -p CPUQuota=100%`) is available, it is used; no system configuration is changed |
| Indexing | 1 worker, governor profile `low`, pause on playback or load |
| Disk | under 3 GB in total; run aborts below 10 GB free |
| Network | loopback only: Home `127.0.0.1:18480`, embedding server `127.0.0.1:18089` (dedicated ports, checked free before start) |

Expected consumption (to be replaced by the workstation's measured figures before start): Home 250 to 450 MB RSS, embedding server 300 to 600 MB RSS when loaded and released on idle unload, average CPU under 0.3 cores with short indexing bursts.

## Isolated test Home
- A fresh `DATA_DIR` and SQLite database under `data/wave-viii-q/soak/home`, with secrets generated for this run only.
- Synthetic fixtures only: the frozen 620-item, 4-language benchmark corpus as catalogue metadata, plus about 40 short `ffmpeg testsrc` clips for playback and transcode. No real library and no real media.
- Accounts: a synthetic admin and two members. Member A sees libraries 1 and 2. Member B sees library 1 only, and library 2 holds "hidden" items for the oracle.
- Intelligence is enabled only inside this test Home, against the local e5-small server.

## Workload schedule (scripted driver, also at nice 19)
| Cadence | Action |
|---|---|
| Every 5 s | One member request, rotating search (lexical, strong, hybrid), similar, constellation, curator and Ask (rate under the per-member limit) |
| Every 30 min | 20 metadata edits, so documents are re-hashed and re-embedded incrementally |
| Every 60 min | Member B's library 2 access is revoked then restored; the next request must reflect it |
| Every 2 h | A 60 s synthetic transcode, during which the governor must hold indexing, which then resumes |
| Hours 6, 12, 18 | `kill -9` of the soak's own Home process, then restart. It must recover with `PRAGMA integrity_check` = ok, no duplicate embeddings, and indexing resuming where it stopped |
| Hours 8, 16 | `kill -9` of the soak's own embedding server. Search must fall back to lexical immediately, the breaker must open and then close after restart |
| Hour 24 | Final delete-hidden oracle with real embeddings, then shutdown |

## Evidence (aggregate, kept in `data/wave-viii-q/soak/evidence/`)
- **Process metrics, every minute:** RSS and CPU of the soak processes.
- **Host metrics, every minute:** load averages, `vmstat` swap-in and swap-out, available memory and free disk.
- **Request outcomes:** p50 and p95 latency per surface, and error counts by status.
- **Index state:** breaker transitions, governor holds, indexing throughput, and index and WAL size over time.
- **Checks:** recovery checks after each crash, and the final oracle result.

The cloud receives only aggregate figures.

## Stop conditions (immediate, the soak's own processes only)
- Available memory under 1.5 GB for 2 minutes, or swap-in over 1 MB/s for 5 minutes.
- Free disk under 10 GB.
- Any sign that another workload is impaired. For example, if the owner's builds or tests slow noticeably, the soak stops. We never stop theirs.
- A failed database integrity check, or a hidden item appearing in any response.
- Any outbound connection from a soak process to a non-loopback address.

## Permitted operations
Only on the processes the soak starts: start, `kill -9`, restart, and delete its own `data/wave-viii-q/soak/` directory after evidence is kept. No other process is signalled. Nothing outside that directory is changed.

## What the owner is asked to confirm
1. The host: the workstation, or the cloud fallback as a non-representative run.
2. The resource limits above.
3. A start window during which the machine stays awake for 24 hours.
