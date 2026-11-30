# Phase 3: resilient multi-Home playback

New: `sourceHealth.ts`, `equivalence.ts`, `failover.ts`; `resolveSources` live mode; availability endpoint; failover route; `FailoverPrompt`; `HelixPlayer.onFatalError`; release gate `multi_home_playback`. No migration.
Defects repaired: a source that stopped sharing could previously still be chosen from a stale catalog; sources `reason` now reports "no longer shares" for unavailable copies.
Tests: 13 backend (real HTTP), 3 frontend.
Limitation: automatic in-player switching is not wired; the viewer picks from the prompt. Real-browser failover NOT_RUN.
