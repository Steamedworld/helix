# Login contrast gate: root cause (Wave VIII-Q, workstream A)

**Verdict: test synchronization defect. The product is accessible at rest.** Evidence is in `docs/wave-viii/evidence/login-contrast-probe-{base,cand}.json`.

## Reproduction
Isolated worktrees, `pnpm install --frozen-lockfile`, production `vite build`, Chromium 158.0.8127.88 (Playwright), 1280x800, same fixtures, load ~0.6 on 4 cores.

| Revision | Full gate runs | Login axe check |
|---|---|---|
| Wave VII baseline `3941243a` | 3 | FAIL 3/3 (6, 6, 3 nodes) |
| Wave VIII `9d81fd03` | 3 | FAIL 3/3 (6, 6, 6 nodes) |

So the Wave VII "30/30" was not stable on a fresh machine either: it is **not a Wave VIII regression**. The other 29 checks passed in all six runs.

## Mechanism
`login()` waits only for `input[type="password"]` to exist and runs axe at once. The sign-in page container carries `animation: cosIn .3s both` (`entryStyles.ts`). axe folds ancestor opacity into the contrast it computes, so a sample ~100 ms into the fade sees effective opacity 0.58 to 0.67 and reports ratios such as 2.44 (label) and 3.97 (field) against the 4.5 / 3 limits. The node count (3 to 7) depends on where in the fade the sample lands, which explains the "6 then 7".

Probe (`tests/browser/loginContrastProbe.ts`, 10 repetitions per mode per revision):

| Configuration | Early sample (old gate behaviour) | After animations finished |
|---|---|---|
| Ordinary motion, baseline | 10/10 runs violate (3 to 7 nodes), 1 animation running, ancestor opacity ~0.67 | 0/10 |
| Ordinary motion, Wave VIII | 10/10 runs violate (6 to 7 nodes), 1 animation running, ancestor opacity ~0.58 | 0/10 |
| `prefers-reduced-motion: reduce`, both | 0/10 | 0/10 |

Reduced motion already disables the animation (`cinema.css`), so the real accessibility result is deterministic there, and the settled ordinary page matches it.

## Correction
`browserQualification.ts` `axe()` now calls an explicit `settle()` first: fonts ready, no running or pending Web/CSS animations (`document.getAnimations()`), two painted frames. It has a 10 s limit and **fails** the check if the page never settles. No violation is filtered, no rule disabled, no sleeps added (a 400 ms sleep before the audit was removed). The page, CSS and visual design are untouched.

Result: browser qualification **30/30 PASS on three consecutive full runs** at the Wave VIII tree.

## Evidence hygiene
`af843146` had overwritten Wave VI's historical `docs/wave-vi/evidence/browser-qualification.json` (a PASS from 2026-12-01) with a failing run. That file is restored from `3941243a`, and the test's default evidence path moves to `docs/wave-viii/evidence/` so a manual run cannot clobber it again.
