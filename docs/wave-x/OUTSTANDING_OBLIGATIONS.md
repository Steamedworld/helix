# Consolidated outstanding obligations (Waves VI–IX → Wave X)

Every item below is NOT_RUN. Each has one procedure and one owner authorization need. Closing a Wave means its obligations live here; nothing is dropped.

| # | Origin | Obligation | Procedure | Needs from owner |
|---|---|---|---|---|
| 1 | VII | Fire KFRASWI: member switch, sign-out, PiP, tablet landscape | Phone matrix C4–C7 | Install authorization for the `.xqual` build on KFRASWI |
| 2 | VI | Offline checks not yet device-verified: lease expiry, storage limits, network loss | Matrix C9, C10, C17 | same |
| 3 | VI | Release build on device (owner-signed or debug-equivalent) | Matrix C16 | same + signing decision |
| 4 | VI/VII | Phones and other tablets: **Lenovo** and **Samsung** | Same matrix per device; one run sheet each | Confirmation the devices exist and are available; device-specific authorization |
| 5 | VI | Amazon ATROWI tablet re-check on the qualified revision (optional) | Same matrix | Only if wanted |
| 6 | IX | Administrator summary and ordinary-member denial on a physical device | Matrix C2, C3 | same as 1 |
| 7 | IX | Emulator run (instrumented) | Optional; Android environment only | none (cloud) |
| 8 | VII/VIII | Android TV qualification | `TV_QUALIFICATION_PROCEDURE.md` | TV hardware, receiver if any, window |
| 9 | IX | External drive (Seagate): backup, read-back, identity, eject, reconnect, isolated restore | `STORAGE_RECOVERY_PLAN.md` + Wave IX-Q Seagate plan | Drive, dedicated folder, window, throw-away passphrase |
| 10 | IX/X | Restore / disaster recovery of a synthetic Home to a fresh host | Deployment rehearsal F11 | Host(s) |
| 11 | X | Multi-Home TLS, reverse proxy, federation, source sharing, cross-Home playback, progress reconciliation, interruption, firewall, health | `DEPLOYMENT_REHEARSAL.md` F1–F12 | Isolated environment (hosts, network, window) |
| 12 | VIII | 24-hour soak (HOLD) | `SOAK_AND_CONTENTION_PROCEDURE.md` | Host and window; model-off unless the owner says otherwise |
| 13 | VIII | FFmpeg contention benchmark | same; only when 1-minute load < 1.0; no other process touched | Quiet-machine window |
| 14 | VI | Real-Home upgrade rehearsal on a copy | `docs/wave-vi/STAGING_UPGRADE_REHEARSAL.md` | Not requested; stays NOT_RUN |
| 15 | VIII | Real-library evaluation | — | Owner decision: stays NOT_RUN |
| 16 | IX | Governor activation on a real Home | Veto-only, default OFF accepted; activation only on an owner-approved Home | Owner decision when wanted |
| 17 | IX-Q/VIII | Age archive decryption verification (IX-Q); new archive for Wave X | `scripts/preserve-wave-ix-q.sh --verify` | Owner runs verification; recipient for new archive |
| 18 | VII | Rebuild APKs from the admitted revision before beta | Done per revision in the evidence folder | none |
| 19 | XI | Physical capture of the Android cultural screens (compiled and unit-tested only) | Add to each phone/tablet run sheet: open the cultural screens with the bridge off and with synthetic data on | Same device authorization as item 1 |
