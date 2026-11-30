# Operator runbook (Wave III)

## Daily
- Settings > Trusted Homes: every relationship should read **Connected**. "Credential: rotation pending" for more than 15 minutes means the new credential was never confirmed; the old one stays valid. Start rotation again.
- Settings > Playback (admin): ffmpeg available, encoder qualified, conversion load (`active` / `max`).

## Sharing
- Pairing grants **nothing**. Share a library explicitly per relationship (view, play). Removing a share takes effect on the next request; streams already open are cut off.
- A Home that disappears from sharing looks identical to a missing item for the viewer. This is intended.

## Credentials
- Rotate: relationship > Rotate credential. Two-phase, 15 minute window; safe to repeat.
- Revoke: relationship > Revoke. If the other Home is offline the disconnect is queued ("Pending revocations") and retried with backoff; the local side is already closed.
- Never copy credentials between machines. Nothing in the UI, logs or API responses shows them; if you can see one, that is a bug: report it.

## Playback trouble
| Symptom | Likely cause | Action |
|---|---|---|
| "busy converting" | all conversion slots used | wait, or raise `HELIX_MAX_TRANSCODES` if the CPU allows |
| "You already have a conversion running" | per-viewer cap | stop the other session; or raise `HELIX_MAX_TRANSCODES_PER_USER` |
| HDR looks washed out | ffmpeg lacks `zscale`/`tonemap` | install an ffmpeg build with libzimg |
| Picture subtitles missing | server cannot transcode | install ffmpeg with an H.264 encoder |
| Failover prompt shows nothing | no equivalent copy shared with you | share the other Home's library, or accept the different cut manually |

## Hardware acceleration
Helix never installs drivers. Install and verify them yourself, then Settings > Playback > Qualify encoders. Until a test encode passes the software encoder is used.

## Backups and upgrades
Back up the data folder (database, encryption key, artwork) before upgrading. Migrations are additive; Wave III adds 0024 (sharing), 0025 (credential lifecycle), 0026 (HDR). Do not downgrade after migrating.

## Release gate
`pnpm --filter @helix/backend exec tsx -e "import('./src/services/federation/trustedHomeReleaseCheck').then(m=>m.runReleaseCheck({full:true})).then(r=>console.log(JSON.stringify(r.gates,null,1)))"` (or the admin release-check route). `browser_qualification` reads NOT_RUN if Chromium is missing.
