# Wave VIII-R: 24-hour soak harness (PREPARED, NEVER LAUNCHED)

Status: **on HOLD.** The harness exists and its guard rails are verified; the soak has not started and will not start until the owner authorises a start window in writing. Plan and limits: `SOAK_PLAN.md`. Operational stability and performance are kept apart: this run reports stability (recovery, isolation, leaks, errors, resource trends). Its latencies describe one confined run and are not a performance qualification.

## What was built (`packages/backend/bench/soak/`)
| File | Role |
|---|---|
| `confine.py` | Runs one command and its whole tree inside the limits, and says honestly how each is enforced |
| `selftest.py` | Proves the limits hold using synthetic children and small limits (about 1 minute) |
| `preflight.py` | Read-only readiness report (tools, memory, disk, ports, kernel vs supervised memory limit) |
| `home.ts` | Isolated synthetic Home: frozen 620-item corpus, 3 synthetic accounts, random credentials, loopback only |
| `soak.ts` | Orchestrator: starts the Home (and model server), runs the scripted workload, records aggregate evidence, enforces stop conditions |
| `tests/soakGate.test.ts` | Release-gate regression: the soak refuses to start without a current owner authorisation |

## Are the limits enforceable? (verified, not assumed)
| Limit | Mechanism | Enforcement | Evidence |
|---|---|---|---|
| 1 logical CPU in aggregate | `taskset` on the whole tree (affinity is inherited) | **Kernel-enforced** | selftest: four busy processes used 0.93 CPU |
| Lowest CPU/IO priority | `nice -n 19`, `ionice -c3` | Kernel (relative priority) | selftest reads both back from the child |
| 2 GB memory (aggregate) | systemd user scope `MemoryMax`, only if a probe confirms the kernel applied it; otherwise a watchdog sums the tree's RSS every second and kills the tree above the limit | Kernel if probe passes, otherwise **supervised** (overshoot bounded by one poll of allocation) | selftest: 600 MB attempt under a 150 MB limit stopped at 160 MB |
| 3 GB storage | Watchdog on allocated bytes under the data directory; also stops below 10 GB free | **Supervised** (no quota without root) | selftest: stopped at 30 MB under a 20 MB limit |
| Host safety | Watchdog stops the tree if MemAvailable stays below 1.5 GB for 2 min | Supervised | in code; exercised with scaled thresholds |
| JS heap `--max-old-space-size=768` | defence in depth only | not a limit (ignores native and off-heap memory) | n/a |
| Loopback only | Bind addresses are `127.0.0.1`; `soak.ts` checks every minute that the soak's own sockets (attributed by inode, so other projects are never counted) are loopback, and stops otherwise | Supervised | shakeout: 0 non-loopback sockets |

Supervised means a runaway could exceed a limit for up to one poll interval; it is stopped, not prevented. If the workstation's user session delegates the memory controller the kernel limit is used instead (`preflight.py` reports which). The tool refuses to run as root, never signals anything outside its own process group, and changes no system configuration.

## Isolation checks that ran (cloud sandbox, shakeout, NOT a soak)
A compressed-clock shakeout ran 7 scaled hours in 112 real seconds, synthetic data, lexical only (no model), inside `confine.py`. Result: `SHAKEOUT OK (harness only; says nothing about 24-hour stability)`: 3,200+ member requests, 0 hidden items ever visible to member B, revoke/restore of member A's private library took effect on the very next request, `kill -9` of the Home at hour 6 recovered with `integrity_check = ok` and no duplicate embeddings, 0 non-loopback sockets, no stray processes left. 429s on Ask are the per-member rate limit under the compressed clock. The embedding-server kill (hours 8 and 16) and the transcode hold (every 2 h) need the model server and real playback and have **not** been exercised.

## Exact procedure (when, and only when, the owner authorises a window)
1. Owner writes `soak-authorization.json` (outside the repository): `{"ownerAuthorized": true, "host": "workstation", "windowStartUtc": "...", "windowEndUtc": "..."}`. The window must cover 24 hours from the start. Without it `soak.ts` refuses (exit 98).
2. `python3 -I bench/soak/preflight.py --data-dir DATA` must say READY (not root, MemAvailable ≥ 4 GiB, free disk ≥ 10 GB, ports 18480 and 18089 free).
3. `python3 -I bench/soak/selftest.py` must pass (about 1 minute).
4. Start, from `packages/backend`:
   `python3 -I bench/soak/confine.py --cpus 1 --mem-mb 2048 --disk-dir DATA --disk-mb 3072 --min-free-gb 10 --stop-avail-mb 1536 --log DATA/confine.jsonl -- node_modules/.bin/tsx bench/soak/soak.ts --dir DATA/home --evidence DATA/evidence --authorization /path/soak-authorization.json --embed --model-dir <e5-small dir> --pooling mean`
   (omit `--embed` for a deterministic-only soak).
5. Watch `DATA/evidence/metrics.jsonl` (per minute: RSS, available memory, swap, free disk, load, non-loopback count) and `events.jsonl`. Stop at any time with SIGTERM to `confine.py`; it stops only its own tree.
6. Afterwards `DATA/evidence/summary.json` gives the verdict: `COMPLETE` (24 h, no gap, no failure), `SHORTENED` (a gap or early end: never reported as 24 h) or `FAILED` (with the reason). Keep the evidence; delete only `DATA/home` if desired.

Stop conditions (soak's own processes only): hidden item visible, integrity failure, any non-loopback socket, free disk < 10 GB, available memory < 1.5 GB for 2 minutes, search failing while the model server is down.

Not done by this harness, on purpose: sleep settings, reboots, anything on Phoenix or the HP Z8, any VM, any real library.
