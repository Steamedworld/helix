# 24-hour soak and FFmpeg contention (Wave X) — NOT_RUN

Both retain their existing rules. Nothing starts without the owner's host and window confirmation.

## Soak
Use `docs/wave-viii/SOAK_PLAN.md` and the harness in `packages/backend/bench/soak` unchanged (limits: one CPU, 2 GB, 3 GB storage, nice 19 and idle I/O, loopback only, no system configuration or sleep changes, no reboot, only its own processes signalled, stop conditions as written). Two changes for Wave X: (1) the E5 model stays NOT_ADMITTED, so the run is **deterministic-only (model off)** unless the owner explicitly asks for the model-enabled variant; (2) it runs from the exact server artifact of the current ledger revision, not from the source tree. A shortened run is reported as shortened.

## FFmpeg contention
Run only when the 1-minute load average is below 1.0 on the chosen host (the workstation has not reached this in any check so far). Do not kill or renice other processes. Compare transcode throughput and playback start time with and without the Home's indexing/administration jobs. If the condition never holds in the agreed window, the result stays NOT_RUN.
