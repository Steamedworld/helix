# Isolated multi-Home deployment rehearsal (Wave X-F) — design; NOT_RUN

Status: **prepared, not executed.** The software parts it relies on are covered by earlier real-HTTP gates between independent in-process instances over plain HTTP on loopback (invite pairing, source sharing, credential lifecycle, multi-Home failover, progress reconciliation). What has **never** been exercised: TLS, a reverse proxy, separate hosts, real firewalls and real network faults. This rehearsal exists to do that, only in an approved isolated environment.

## Boundaries
No production deployment, no public DNS, nothing exposed to the internet, no real library, no real accounts, no Phoenix or Z8 access, no 24-hour soak (HOLD), no FFmpeg contention test unless the machine is quiet (load < 1.0). Real peer tests need an approved isolated environment (decision D-7: which hosts, which network).

## Topology
Three Homes from the **same** server artifact, each with its own data directory, throw-away secrets and generated media: Home A (source), Home B (viewer), Home C (second source, for failover). Each sits behind its own TLS reverse proxy on a private network segment, with a private CA created for the rehearsal (never a public certificate; the CA key is deleted afterwards). Names resolve via `/etc/hosts` or a private resolver inside the isolated segment only.

## Reverse proxy requirements (to validate)
Static web build at `/`; `/api` forwarded to the Home; `X-Forwarded-Proto/Host/For`; WebSocket/streaming without buffering; byte-range requests for media; request-body and timeout limits compatible with long streams; `BASE_URL` set to the proxy's HTTPS URL (Trusted Home direct playback depends on it). Candidate: Caddy (small config); nginx as an alternative. Example configuration is produced and tested by the rehearsal, not shipped before.

## Scenarios and pass criteria
| # | Scenario | Pass criterion |
|---|---|---|
| F1 | Credential provisioning | Secrets generated per Home; first-run setup completed on loopback **before** exposure; `secretsHealth` shows `explicit_secret`; no secret in logs (captured-log leakage scan) |
| F2 | TLS | Peers verify the private CA; plain-HTTP peer URL refused or warned; certificate expiry visible in health notes |
| F3 | Federation invitation | Create → share → accept across proxies; each relationship has its own credential |
| F4 | Source sharing | Only libraries explicitly shared are visible/playable on B; unshared ones are not |
| F5 | Cross-Home playback | Direct and proxied playback of generated media; byte-exact; token refresh across a 3-minute refresh interval |
| F6 | Progress reconciliation | Progress written on B for a source item reconciles to A without regressing newer positions |
| F7 | Network interruption | Cut A's proxy/network: B marks the source degraded, playback fails over to C when equivalent, no data loss; restore: sync resumes |
| F8 | Revocation | Revoke on A: B's playback and sync stop at the next authorization point; audit event recorded |
| F9 | Firewall/exposure | Only the proxy port is reachable between segments; Home ports, SQLite files and the data directory are unreachable from the peer segment; port scan from B shows exactly the expected ports |
| F10 | Health monitoring | `/api/v1/health` and admin Home-health summary reflect F7/F8 states within one probe interval |
| F11 | Backup and disaster recovery | Backup of A; destroy A; restore to a fresh host; B reconnects (credential continuity) and playback works |
| F12 | Upgrade under federation | Upgrade A while B is connected (X-B artifact path); the pre-upgrade backup exists; relationship survives |

## Evidence
Per scenario: artifact revision and checksum, commands, timestamps, pass/fail, captured excerpts with secrets redacted. Failures are findings.

## Known risks to watch
Unauthenticated first-run setup (D-5); `isPrivateUrl` heuristics decide whether direct URLs are exposed; derived-secret fallback when only `MEDIA_TOKEN_SECRET` is set; the web build is not served by the server.
