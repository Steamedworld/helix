# Wave VIII Phase 3 gate: Personal Curator

Status: software gate PASS (backend and web). Physical rendering: NOT_RUN. Native phone and tablet: NOT_DONE.

## What shipped

* Consent. Viewing history is used only after the member turns on `curatorUsesHistory` (default off). Without it the curator offers catalogue-based starting points and labels them as such. Nothing about the member's history is read.
* Private taste profile: weights over themes, genres and creators. No titles, no viewing dates. Stored in `intel_member_profiles`, visible only to its owner as a summary, never in administrator diagnostics (a count only).
* Validity. A stored profile is reused only if its key still matches: member, exact authorised libraries, history revision (watched and watchlist counts and latest update), scope-local catalogue and classification revisions, review revisions, taxonomy version and consent. Anything else rebuilds it from what the member can see now.
* Opt-out deletes the profile at once, through the curator route and through the generic preferences route, and nothing rebuilds it until consent returns. Reset forgets what was learned. Deleting the member removes it.
* Suggestions: deterministic, explained. Each has a reason (theme, creator, genre, overlooked), a truth label (fact for catalogue data, inferred for themes) and, for themes, verbatim evidence re-verified against current metadata. A theme reason names up to two titles the member actually watched.
* Diversity: a greedy selection that discounts titles resembling ones already chosen and stops one theme taking more than half of the list.
* Overlooked: a strong match that has sat in the library at least 60 days and was never started by this member. Uses only the member's own signals.
* Viewing programmes: a few unfinished films on one theme within a time budget, varied by genre, shortest first. Saved through the existing collection endpoints as a private collection.
* Intelligent collections (`kind: intelligent`): closed-vocabulary, bounded rules (themes, match, excluded themes, genres, years, unwatched, minimum strength, sort, limit). Evaluated per viewer inside their libraries, private and household visibility preserved, off while Helix Intelligence is off. Unknown keys, free text, SQL-like keys and oversize lists are refused; a rule can never become an executable query.
* Cinema OS: Personal Curator screen (privacy card that says what is used and stored, picks with reasons and fact/inferred labels, overlooked, programme builder), entries on Explore.

## Evidence

| Check | Result |
|---|---|
| Backend full suite | 1467 pass in 101 files (baseline 1408) |
| Phase 3 backend tests | 17 (`intelCurator.test.ts`) plus 1 quality test |
| Web tests | 157 pass (6 new in `cinema/curator.test.tsx`) |
| Consent default | off; history unused; no profile stored; basis reported as catalogue |
| Own signals only | another member's heavy viewing leaves my suggestions byte-identical; another member's profile is never created |
| Delete-hidden oracle | suggestions identical to a library that never held the hidden titles |
| Revocation and history removal | profile key changes and the profile is rebuilt; influence from a title in a revoked library is gone; hidden titles never named as a reason |
| Opt-out and reset | profile row deleted immediately; no automatic reconstruction until consent; reset then rebuilds only with consent |
| Diagnostics | aggregate profile count only; no taste data, member ids or titles |
| Collections | rules validated; household and private visibility; per-viewer scope; revocation on next read; unwatched is per viewer; closed when intelligence is off |
| Existing suites | unchanged and green |

### Recommendation quality (synthetic corpus, ground truth by construction)

10 synthetic members, each having watched 5 titles across two themes. Theme precision@10 of the Personal Curator is 0.46 against 0.23 for the shipped recommender (genres and credits): about double. Distinct themes in the top 10: 9.6 against 9.5, and the largest single theme takes 35 percent of the list. These show the mechanism helps and does not collapse diversity. They do not show quality for real viewers. Two weights (themes 1.5, genres 0.5, creators 0.8) and the half-list theme cap were set after a first run at 0.24 showed the creator signal and a cap of three were hiding theme matches; creators are random in the synthetic corpus, which understates their real value. Real-viewer quality: NOT_RUN.

## Known gaps

* Native phone and tablet Curator screen: NOT_DONE (no JDK on the workstation). Web only; not native parity.
* The profile uses no embeddings. Embedding-based taste is deliberately not shipped without a verified real model.
* Overlooked is based on how long a title has sat in the library, not on household behaviour, because other members' activity is never read.
* Programmes cover films with a known runtime; series are excluded.

## Change-impact note

Targeted call-site analysis (GitNexus not available here). Edits to existing code are additive: two exported helpers in `recommendations.ts` (`loadSeeds`, `loadFeatures`, previously private) with no behaviour change; a listener hook in `preferences.ts` called after a save; a third collection kind handled alongside manual and smart; the collection response now returns rules for intelligent collections; extra capability flags. Existing recommendation, preference and collection tests pass unchanged.
