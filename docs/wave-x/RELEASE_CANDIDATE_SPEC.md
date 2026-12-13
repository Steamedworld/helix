# Helix release candidate specification (Wave X-A)

Status: specification for a future governed release. Nothing here is published, signed or deployed. Production is NO_GO.

## 1. Components and identities
| Component | Package / id | Version source | Build output |
|---|---|---|---|
| Server (Fastify + SQLite) | `@helix/backend` | `packages/backend/package.json` (0.1.0) | `packages/backend/dist/` via `pnpm build` |
| Web application | `@helix/frontend` | `packages/frontend/package.json` (0.1.0) | `packages/frontend/dist/` (static; **not served by the server**, see 5) |
| Shared types | `@helix/shared` | `packages/shared/package.json` | compiled into backend `dist/shared` |
| Phone/tablet app | `app.helix.mobile` | `clients/android/VERSION` (versionName), `versionCode` 4000 | `app-mobile` |
| Television app | `app.helix.tv` | same VERSION, `versionCode` 4001 | `app-tv` |

Android builds: `release` is minified and **unsigned**; `debug` is signed by the throw-away debug key and uses application id suffix `.cinema` (never replaces `app.helix.*`). A **qualification** build (`-PhelixQualSuffix=.xqual`) uses `app.helix.mobile.xqual` / `app.helix.tv.xqual` so it can sit beside every earlier install. The suffix must match `.[a-z][a-z0-9]{2,15}`; anything else is ignored.

## 2. Release profiles
| Profile | Server | Android | Intended use |
|---|---|---|---|
| development | `NODE_ENV` unset; dev fallbacks for secrets | debug `.cinema` | developers, demo adapters |
| qualification | `NODE_ENV=production`, throw-away secrets, synthetic Home | debug `.xqual` | physical-device and rehearsal runs; never distributed |
| release candidate | `NODE_ENV=production`, owner secrets | release unsigned, then owner-signed | future production; **no key exists** |

Release APKs must contain none of the Cinema OS demonstration (`check-release-purity.sh`; gate `release_android_purity_identity`, with the debug APK as the positive control).

## 3. Versioning
One version string per surface: server/web/shared share `0.1.0` (enforced by `tests/releaseHygiene.test.ts`); Android has its own `VERSION` and monotonically increasing `versionCode` (mobile 4000, TV 4001). The schema version is the migration count (currently 38: `0000`..`0037`, append-only). **Proposal:** before a production release, move all surfaces to one release version and tag the exact commit; decision D-1.

## 4. Build reproducibility and manifests
- Server artifact: `scripts/package-server.sh [outdir]` produces `helix-server-<rev8>.tar.gz` (sorted entries, fixed mtime from the commit, numeric owner 0, `gzip -n`), `SHA256SUMS`, `release-manifest.json`. It refuses a dirty tree. Built twice on the same machine it gives the same checksum (`scripts/verify-server-artifact.sh`, gate `release_server_artifact`). Cross-machine reproducibility is **not** claimed: it depends on Node/pnpm/tool versions (recorded in the manifest only where deterministic).
- Manifest: `pnpm --filter @helix/backend exec tsx scripts/release-manifest.ts [--artifacts dir] [--out file]`. Contains revision, dirty flag, versions, Android identities, migration list with SHA-256, lockfile SHA-256, dependency-integrity pins, artifact checksums. It contains no timestamps, so identical trees give identical manifests.
- Android: `clients/android/scripts/package-apks.sh` (records revision, refuses dirty trees, writes `BUILD_INFO.json`). Debug and release APKs are **not** byte-reproducible across machines (embedded timestamps/debug key); release APK reproducibility is not claimed.

## 5. Dependency integrity
pnpm lockfile (`--frozen-lockfile`, with `.npmrc` and `.pnpmfile.cjs` shipped in the artifact because they are part of the lockfile checksum); Gradle wrapper distribution checksum pinned; Gradle dependency verification metadata enabled. Install scripts are allow-listed (`allowBuilds` in `pnpm-workspace.yaml`).

## 6. Deployment shape (as built)
The server listens on HTTP (`PORT`, default 3001). It does **not** serve the web build: the operator's reverse proxy must serve `packages/frontend/dist` as static files and forward `/api` to the server, terminate TLS, and set `X-Forwarded-*`. The artifact has no `node_modules`: install on the target with `pnpm install --prod --frozen-lockfile` (needs a native build or prebuilt binary for `better-sqlite3`). The working directory when starting must be `packages/backend` (migrations folder is resolved from `cwd`). Existing deployment tooling: none beyond these scripts and the checklists in `docs/PRODUCTION_CONFIG.md` and `docs/wave-iii/DEPLOYMENT_CHECKLIST.md`; no container image, service unit or proxy configuration is shipped. **Proposal (D-2):** ship an example service unit and Caddy configuration generated and tested in the deployment rehearsal.

## 7. Supported upgrade paths
Qualified on synthetic Homes: from schema `0026` (Wave III), `0031` (Wave V), `0033` and `0036` to `0037`, plus the earlier Wave III/IV/V rehearsals. **Not qualified:** anything older than `0026`, and downgrade by running older code on a newer schema (additive migrations tolerate it in practice; the supported rollback is restore of the pre-upgrade backup). Proposal: the first release supports upgrade only from the tagged candidate or later; older Homes first upgrade to it.

## 8. Application update path (Android)
Install over the existing package with the **same signing key**; sign-in and downloads persist. A production key does not exist, so the first signed release cannot upgrade a debug-signed install in place (signature mismatch); users would reinstall and re-pair. Decision D-3.

## 9. What this specification does not cover
Signing keys, store listings, publishing, TLS certificates, DNS, public exposure, Google Cast (BLOCKED), DLNA (deferred), TV administration (deferred), semantic models (E5 NOT_ADMITTED), governor activation, Wave XI cultural importer.
