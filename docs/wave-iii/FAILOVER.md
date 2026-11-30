# Multi-Home playback failover (Wave III, Phase 3)

## Rules
- **Source Homes keep authority.** Every candidate is probed through `GET /api/v1/federation/media/:id/availability` with the viewer's own per-relationship credential. A Home that stopped sharing answers like a missing item, so a stale catalog can never revive it.
- **Equivalence before substitution.** Copies are `verified` (same edition tokens, runtimes agree), `probable`, or `mismatch`. A different cut or edition (Director's Cut, Extended, Theatrical, ...) is never offered or switched to; the response only reports how many were excluded.
- **Bounded.** At most 4 probes per request, 3 s timeout, no redirects. A circuit breaker opens after repeated failures (`cooling_down`), and automatic switching is limited to 2 per 10 minutes per viewer and title. After that the viewer is only offered a choice.
- **No silent progress writes.** Source selection and failover never write watch progress. The resume point is clamped inside the target copy's runtime and flagged `resumeVerified`.
- **Recovery is offered, never forced.** When the original Home is healthy again, `intent: recovery_check` lists it first; it never auto-switches.
- No proxy chaining: a Home only relays its own direct peers.

## API
- `GET /api/v1/media/:id/sources?live=1`: copies with `equivalence` and `health`.
- `POST /api/v1/media/:id/failover` `{positionSeconds, failedItemIds?, intent?}`: returns `{action: auto|offer|none, reason, alternatives, excludedDifferentCut, autoSwitchesRemaining}`. Writes nothing.

## UI
When the player gives up after its automatic reconnects, `FailoverPrompt` lists verified copies as explicit buttons with the resume time. Probable matches are labelled "may differ slightly".

## Qualification
`tests/multiHomePlayback.test.ts` (13 tests, real HTTP, five instances): Cabin (1080p), Lake (720p, same cut), Studio (different cut), Vault (equivalent but ungranted), plus the viewer. It is a **backend session qualification**. **Real-browser failover is NOT_RUN in this phase** (see Phase 5).
