# Wave VIII Phase 5 gate: Local Intelligence Engine

Status: Development GO. Real-model qualification NOT_RUN (no model admitted, none downloaded). Production NO_GO.

## What shipped
* **Resource governor** (`services/intel/governor.ts`): hardware profiles `low` (default, sized from the measured i5-7500T: 4 cores, AVX2+FMA, no AVX-512, no GPU), `balanced` and `high` (estimates, labelled as such). Indexing holds for playback and conversions, for machine load above the profile ceiling, and outside an optional overnight window (wraps midnight, timezone offset aware). Held state and reason are reported in status.
* **Resumable indexing**: pull-based queue (documents whose embedding is missing or stale), bounded batches from the profile, breaker with backoff, yields between batches. Restart resumes where it stopped.
* **Dual-index model change**: a candidate model builds beside the active one and serves nothing. Activation is refused until it covers every current document. The previous model's embeddings are kept so rollback is immediate. Unused model data is removed only on request.
* **Helix Control → Intelligence** (Production Control): status, provider health, coverage, governor profile and overnight window, candidate activate and rollback, theme review with verbatim wording and permanent decisions. No model download or install control or endpoint.
* Lexical fallback is unchanged: with no model, a slow model or an open breaker, search, Constellations, Curator and Ask Helix use strong text matching.

## Evidence
* `tests/intelEngine.test.ts` (10 tests): governor decisions, window wrap and timezone, playback hold and resume, window hold and resume, dual-index not-ready refusal, activation, rollback, prune, admin-only routes, no download routes. Existing `intelligenceDiscovery` tests still pass with the governor in the path.
* `src/cinema/intelligencePanel.test.tsx` (4 tests).

## Limits and gaps
* Hardware profile numbers (batch, pause, load ceiling) are reasoned from the CPU, not measured under load: workstation latency and transcode contention benchmarks are NOT_RUN (workstation load 6 to 16 against the required below 1.0).
* Helix does not host a model, so "model unloading" is the provider's own keep-alive; the governor stops sending work, which lets it idle.
* No candidate-model quality comparison (e5-small vs bge-small): BLOCKED, no model artifact.
* Quiet hours are an indexing window only; query-time model calls are bounded by gates, timeouts and the breaker, not by the clock.
* Benchmark results are not shown in the console: they are command-line, synthetic, and reported in release documents.
* Classic console (non-Cinema) has no Intelligence section. Native Kotlin parity NOT_DONE (no JDK). TV surfaces deferred.
