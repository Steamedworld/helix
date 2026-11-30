# Physical qualification kit (Wave V)

Extends the Wave IV kit (N1–N15, `docs/wave-iv/physical-qualification/`). All Wave V work was built and tested on one headless Linux machine: no phone, tablet, TV, Fire OS device, emulator or Chromecast was available. **Every check below is NOT_RUN** until a person records evidence (PASS / FAIL / BLOCKED / NOT_RUN) with the Wave III evidence template. Wave IV N1–N15 remain NOT_RUN as well and must be run first on the Wave V APKs (exact revision in `BUILD_INFO.json`).

| ID | Check | Needs | Pass condition | Status |
|---|---|---|---|---|
| F1 | Fire OS install, sign-in, D-pad, playback | Fire TV / Fire tablet | N1, N8, N9 behaviours hold; no Play Services assumed | NOT_RUN |
| O1 | Download then watch offline | phone, Home with Download granted | Airplane mode: downloaded title plays, seeks, shows no network error | NOT_RUN |
| O2 | Resume interrupted download | phone | Toggle network mid-download: resumes by Range, final SHA-256 verified | NOT_RUN |
| O3 | Storage full and low storage | phone | Clear error before/during download; partial files cleaned; nothing corrupt playable | NOT_RUN |
| O4 | Offline progress reconciliation | phone + web | Watch offline to 20:00, watch on web to 5:00, reconnect: user is asked, nothing silently lost | NOT_RUN |
| O5 | Lease expiry and sign-out | phone | After lease expiry playback is refused; sign-out removes downloads (or keeps by choice) | NOT_RUN |
| O6 | Device revocation while offline | phone + admin | Admin revokes; device cannot renew or stream on reconnect; already-downloaded bytes remain (documented, no DRM) | NOT_RUN |
| O7 | Encrypted store at rest | rooted/adb run-as | No readable titles or tokens in app storage | NOT_RUN |
| C1 | Phone hands off to real TV | phone + Android TV, same member | TV confirms, plays at handoff position; pause/seek from phone; Stop returns position | NOT_RUN |
| C2 | Cast refusals | phone + TV | Other member's TV is not listed; decline and 2-minute expiry leave TV idle | NOT_RUN |
| C3 | Revoke receiver mid-cast | TV + admin | Playback ends within one poll interval | NOT_RUN |
| C4 | Google Cast / Chromecast | Chromecast | Not implemented (needs App ID); expected NOT_RUN/BLOCKED | BLOCKED |
| P1 | Web progress conflict banner | two browsers or browser + phone | Stale writer sees the conflict banner, not a silent rewind | NOT_RUN |
| P2 | Source switch non-zero position (browser) | browser, multi-Home | Switching source keeps position | NOT_RUN |
| K1 | Robolectric/Compose focus tests | CI with `-PwithFocusTests` | Pass | NOT_RUN |
