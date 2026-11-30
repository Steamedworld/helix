# Deployment checklist (nothing has been deployed)

- [ ] Wave III branch reviewed; owner authorizes push/merge (not done).
- [ ] Back up data folder and note the current revision.
- [ ] `pnpm install --frozen-lockfile && pnpm build`
- [ ] Release gate (full) all PASS; `browser_qualification` PASS or an accepted NOT_RUN.
- [ ] `HELIX_BASE_URL` set to the public HTTPS address; reverse proxy forwards `X-Forwarded-*`.
- [ ] Start; migrations 0024–0026 apply without error.
- [ ] Existing relationships still connected; **review sharing** (legacy Home-wide credentials keep their prior scope until re-paired).
- [ ] Qualify encoders on the production host (optional).
- [ ] Complete physical checks P1–P3 at minimum (physical-qualification/README.md).
- [ ] Rollback plan: stop, restore the backup, start the previous revision.
