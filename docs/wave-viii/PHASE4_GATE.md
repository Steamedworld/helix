# Wave VIII Phase 4 gate: Ask Helix

Status: Development GO. Real-model qualification NOT_RUN (no model admitted). Production NO_GO.

## What shipped
* Deterministic multilingual planner (English, Spanish, French, German cues): theme, genre, year and decade, runtime, creator, "like <title>", unwatched, personal taste, exclusions. Vocabularies for genres, creators and titles are read from the member's scope only.
* Closed read-only executor: scoped SQL filters, effective theme assertions (admin rejections honoured), scoped similar titles, scoped lexical search, optional consented taste boost. No operation takes free text as SQL, calls an endpoint, writes, or reaches outside the member's libraries. Scope is a SQL predicate before every cap and count.
* Answers carry understood chips, per-match `why` lines labelled fact or inferred, verbatim evidence re-verified against current metadata, honest `unsupported` statements (mood, country, language, tradition, structure, awards) and scope-local relaxation counts.
* Ephemeral conversations: in memory, bound to the member, hold only the last structured plan, 20 minutes, 20 turns. Scope is re-resolved every turn, so revocation applies on the next turn. Another member cannot use or end a conversation.
* Optional `PlanAssistant` seam. A model may only propose known theme ids, in-scope genres and bounded numbers; everything else is dropped; failure or a 3 s timeout falls back to the deterministic plan. No model is shipped.
* Protection: `Gate(2, 6)` concurrency, 30 questions per minute per member, 300-character query cap.
* Cinema OS: Ask Helix screen at `/ask`, Explore entry, honest basic-mode note, off state. TV surface deferred.

## Evidence
* `tests/intelAsk.test.ts`: 18 tests, including the delete-hidden oracle, hostile query text, instruction-like metadata, member binding, revocation between turns, rate limit, assistant validation and failure.
* `src/cinema/askHelix.test.tsx`: 6 tests.

## Limits and gaps
* "Hallucination" claim: titles shown always come from scoped SQL, so ids cannot be invented. That is not a claim about the correctness of inferred theme tags, which are synthetic-benchmark only.
* Planner recall on real, messy queries is NOT measured; the owner review sample (Phase 5) is the planned check.
* No real LLM assist was qualified: BLOCKED (no model artifact).
* Native Kotlin parity NOT_DONE (no JDK). Routes are documented in `NATIVE_API.md`.
* Impact analysis: GitNexus unavailable in the cloud; call sites checked by targeted search. Only additive changes to `classifier.ts` (`fold` export, `matchThemeTerms`), `library.ts` capabilities (`ask`), and `server.ts` registration.
