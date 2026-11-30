# Wave IV · Phase 4 — Television (Android TV / Google TV)

`clients/android/app-tv` (applicationId `app.helix.tv`, Leanback launcher, no touchscreen required). It reuses the same
native API, session manager, view models and Media3 player as the phone; only the ten-foot UI is TV-specific.

## Pairing (no cloud service, no password typing on a remote)
1. The TV calls `POST /auth/pair/start` and shows an 8-character code (`ABCD-EFGH`, unambiguous alphabet, ~40 bits, 10 minute life).
   It keeps a separate high-entropy **poll secret**; the code alone cannot collect tokens.
2. A signed-in household member enters the code on the web (Settings → Add a TV) or any signed-in client. `lookup` shows the
   device name; **nothing is granted until they press Approve** (or Decline).
3. The TV polls with its secret and receives an ordinary device session **once** (compare-and-swap; concurrent polls: one winner).

Security properties (all covered by `tests/devicePairing.test.ts`, 14 tests): hashed code/secret at rest; start limited per IP (10/10 min),
approve/lookup limited per member (10/5 min) and per IP, poll limited per pairing and IP; expired/denied/consumed codes are rejected;
uniform 404 for unknown/wrong-secret/consumed; disabled approver yields no session; pairing sessions are individually revocable and
appear in device management; pairing never issues library access beyond the approving member's own, and reuses no invitation,
federation or viewer credentials. Pending pairings are capped (200) so the endpoint cannot be used to fill the database.

## Ten-foot UI
Large type scale (`HelixType.Television`), focus ring + scale on every control, shelves with `focusRestorer`, last-focused item per screen
remembered (`FocusMemory`) so Back from details/player returns to the same card, top bar always reachable with D-pad Up (no focus traps).
Player: OK toggles play (first press reveals controls), ◀/▶ seek −10 s/+30 s, ▲/▼/Menu opens audio & subtitle selection, media keys supported,
Back leaves and saves the confirmed position. Failure, end-of-episode and source-switch offers are focusable dialogs.

## Verification
| Check | Result |
|---|---|
| Pairing backend adversarial suite (14) + API contract + gate wiring | PASS |
| Web `PairTvPanel` tests | PASS |
| Kotlin pairing client: 3 mock-Home tests + real-Home pairing test (approve, single use, revoke, code-only poll rejected) | PASS |
| `:app-tv:assembleDebug` | PASS |
| D-pad focus tests (Robolectric + Compose test, real focus components) | see PHASE4 results in final report |
| Physical Android TV / Google TV, real remote, HDR/refresh-rate, performance on TV hardware | **NOT_RUN** (no device; not authorized) |

Performance: no on-device measurements were possible. Design choices that matter on weak TV SoCs: artwork loaded lazily by Coil,
shelves and grids are lazy, one ExoPlayer instance owned by a ViewModel, no animation beyond a focus scale.
