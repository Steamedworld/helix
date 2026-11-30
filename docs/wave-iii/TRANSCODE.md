# Transcode resource management and acceleration diagnostics (Phase 4)

- **Server cap:** `HELIX_MAX_TRANSCODES` (default 2) concurrent conversions.
- **Per-viewer cap:** `HELIX_MAX_TRANSCODES_PER_USER` (default 1) heavy (audio-transcode/transcode) sessions per viewer, so one viewer cannot occupy every slot. A viewer's seek or track change replaces their own session instead of stacking. Remux sessions are not capped per viewer.
- **Rejections** return 503 with `Retry-After: 5` and a plain message that distinguishes "you already have a conversion running" from "Helix is busy".
- **Operator diagnostics:** `GET /api/v1/admin/playback/capabilities` now includes `canTonemap`, `canBurnSubtitles`, `maxTranscodesPerUser` and `load` (`active`, `max`, per-session `mode`/`ageSeconds`/`tonemap`/`burnIn`, counters of rejections). No viewer, file or path is exposed.
- **Hardware acceleration:** reported as compiled / detected / qualified separately (Wave II). Tone-mapping and burn-in run in software; GPU encoders receive the already-SDR frames (VA-API: filters, then `format=nv12,hwupload`). Helix never installs or changes GPU drivers.
- **GPU qualification: NOT_RUN.** No GPU is present in this environment; only the software encoder was exercised.
