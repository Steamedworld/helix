# Helix Wave III — Architectural Inventory

Baseline: Wave II final commit `2ddf1ce3` (branch `claude/project-thread-6v67nn`, pushed, not merged). Wave III works on `claude/project-thread-5d1od7`, created from that commit. Nothing is pushed, merged or deployed by Wave III without owner authorisation.

Classification: **Q** existing and qualified · **I** existing but incomplete · **M** missing · **R** needs targeted repair.

| Area | State | Finding |
|---|---|---|
| Federation authentication (Home-wide token + per-relationship credential) | Q | `authenticateFederationCredential`; relationship credentials bound to one peer. |
| Relationship credentials: issue, recover, revoke | Q | Rotation on demand, interrupted-revocation handling and bounded transition are missing (Phase 2). |
| **Source-side authorization** | **R** | **Every paired Home received the source's complete catalog.** Fixed in Phase 1. |
| Library access grants | I | Viewer-side `library_permissions` only. Source-side per-peer grants added (migration 0024). |
| Catalog sync (full / incremental) | I | A full sync never pruned items absent from the response (docs said it did). Pruning now applies to scoped sources. |
| Tombstones | I | Rows carried no library, so a scoped peer could not be limited to its own deletions. `library_id` added. |
| Playback authorization / signed stream URLs | I | Intent token was not bound to the relationship; revocation could not deny a still-valid URL. Now re-checked per request. |
| Playback refresh | Q | Viewer-side HMAC token; the source re-authorizes on every intent. |
| Playback sessions | Q | Ownership fixed in Wave II. |
| Media equivalence / source selection | Q/I | Conservative (Wave II). Live health and failover are missing (Phase 3). |
| FFmpeg integration, decision engine | Q/I | Software remux/transcode qualified with synthetic media; no HDR strategy, no image-subtitle burn-in, no per-client process cap (Phase 4). |
| Hardware acceleration | I | Detection exists; GPU qualification NOT_RUN (no GPU on this host). |
| Frontend navigation and accessibility | I | Drawer does not trap focus (Phase 5). |
| API contracts | I | `/api/v1` is consistent but un-versioned in documents; native-client inventory missing (Phase 5). |
