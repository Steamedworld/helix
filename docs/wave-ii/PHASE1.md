# Wave II — Phase 1: Engineering foundation and runtime reliability

## A. Package management

- Moved install-script authorization from deprecated `package.json#pnpm.onlyBuiltDependencies` to `pnpm-workspace.yaml#allowBuilds` (supported by the installed pnpm 10.28) and filled the placeholder values: `better-sqlite3: true`, `esbuild: true`, `es5-ext: false` (its postinstall only prints a message). No wildcard authorization.
- Pinned `packageManager: pnpm@10.28.0`.
- **Clean-install qualification (isolated copy, fresh store, side-effects cache off):** `pnpm install --frozen-lockfile` exit 0 with no warnings; better-sqlite3 native binding built and loads; SQLite 3.49.2 with FTS5; esbuild binaries installed; `pnpm build` exit 0; scanner/library tests pass against the fresh install.

## B. React correctness

- `Integrations.tsx`: the admin gate returned before `useEffect`. The gate is now a thin wrapper rendering `IntegrationsAdmin`, so hook order is constant and non-admins never call the admin API.
- `LibraryDetail.tsx`: `loadData` / `loadPermissions` are memoised on their real inputs (`id`, `isAdmin`) and listed as effect dependencies; navigating between libraries reloads correctly.
- `react-hooks/rules-of-hooks` promoted to **error**. Lint: 0 errors, 0 warnings.
- Regressions: `Integrations.test.tsx` (3), `LibraryDetail.test.tsx` (2).

## C. Trusted Home lifecycle review

| Target | Finding | Action |
|---|---|---|
| Interrupted outbox recovery | **Defect.** Rows marked `in_progress` by a terminated process were never selected again. | Worker start recovers all `in_progress` rows to `pending`; each tick recovers rows `in_progress` longer than 10 min. Re-send is idempotent at the source (strictly-newer `updatedAt` wins). |
| Concurrent enqueue vs completion | **Defect.** Enqueue updates an in-flight row's payload but leaves status; the worker then marked it `synced`, silently dropping the newer position. | `synced` is now conditional on the transmitted `local_updated_at`; otherwise the row is re-queued immediately. |
| Settings changed while pending | Verified: push/sync disable → abandon without transmission (existing test). | — |
| Per-user identity opt-out after enqueue | **Defect.** The stored hash was transmitted even after the operator disabled per-user identity. | Hash is withheld unless identity is still enabled at transmission; job is sent in node mode, as a fresh write would be. |
| Secret rotation with queued jobs | Verified: queued jobs carry the hash derived at enqueue; read path retries with `TRUSTED_HOME_VIEWER_IDENTITY_PREVIOUS_SECRET`. No user id is stored, so re-derivation at send time is intentionally impossible. | Documented. |
| User vs aggregate separation (source) | **Defect.** Node-aggregate reads selected the most recent row of *any* kind, so a per-user row could surface as household aggregate. | Aggregate reads filter `viewer_identity_kind = 'node'`. |
| Missing identity secret (viewer) | **Defect.** With per-user identity enabled but no secret, the viewer silently fell back to an aggregate read and showed household progress as the profile's own. | Returns `{ available: false, error: 'identity_unavailable' }` with no upstream read. |
| Retry classification | **Gap.** 400/404/410/413/422 consumed all attempts. | Terminal statuses abandon immediately (`push_abandoned_terminal`); 401/403/408/429/5xx/transport stay retryable. |

Regressions: `tests/trustedHomeLifecycle.test.ts` (8). Seven of the eight fail against the baseline source.

## D. Repository knowledge tooling

`npx gitnexus analyze` (1.6.12) ran successfully: 5,340 nodes, 11,680 edges, 235 flows. The full-text (FTS) extension could not be downloaded through the proxy, so BM25 search is disabled — **NOT_RUN** for FTS. The tool rewrote only the marked `gitnexus` block in `AGENTS.md`/`CLAUDE.md` (no user-authored content exists outside the markers) and added skill files under `.claude/skills/gitnexus-*`; the previous customised skills were preserved. Committed separately from product changes. Impact analysis (CLI) for every edited symbol returned LOW; `detect-changes` reports "critical" because the two large route-registration functions (`nodeRoutes`, `federationRoutes`) resolve as UNKNOWN-risk containers — the edits inside them are the two targeted read-path fixes above.

## Validation (sequential)

typecheck ✓ · lint ✓ (0/0) · backend 1063/1063 · frontend 48/48 · build ✓ · smoke 12/12 · release gate 7/7.
