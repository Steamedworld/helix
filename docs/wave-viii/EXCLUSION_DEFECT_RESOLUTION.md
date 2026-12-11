# Excluded-genre leakage: defect and resolution

Found by the final E5 evaluation (2026-12-08). Fixed as ordinary product maintenance; the E5 campaign was not reopened and no model or threshold was touched.

## What was wrong

In the final run, on the exclusion queries the semantic-fusion system returned 6 titles of a genre the query had excluded in its top 10, where the planner alone returned 0. Reading the per-query rows showed the cause was upstream of fusion:

1. **The planner did not read some exclusions.** "ghost stories that aren't horror" and "forbidden romance …, nothing set in a war" were both recorded as `exclusion_not_recognized`. The planner knew only `without, no, not, except, avoid` and a few foreign words; it did not know contractions ("aren't"), "nothing", "minus", "excluding" with fillers, and it looked only at the three words after a cue, so "nothing **set in a** war" missed "war". It also handled only the first occurrence of each cue, so "no comedies, no horror" kept only one.
2. **Nothing said so.** An exclusion the planner could not read vanished: no chip, no notice. With nothing to enforce, the planner's list was empty or thin and any additional (semantic) candidates were unfiltered by that exclusion.
3. **Gaps in the checks.** A title with no genre information at all passed a genre exclusion because it had no genre rows to match; Ask Helix and intelligent collections let unclassified titles through theme exclusions (only ordinary search was strict).

The enforced predicates themselves were correct: when an exclusion was read, no excluded title was ever returned (0 recognised violations in every system).

## What changed

| Area | Change |
| --- | --- |
| Planner (`ask/planner.ts`) | Every exclusion cue is processed, not just the first. Cue list covers English, Spanish, French, German, Italian and Portuguese, with contractions with and without the apostrophe, "nothing", "none of", "minus", "excluding", "other than", "but not". Filler between the cue and the thing excluded is skipped ("set in a", "with any"); stop words ("but", "just", "only", "pero", "aber" …) end the phrase so a following request is not swallowed; "or/and/nor/y/ni/ou/oder" join several exclusions. |
| Unreadable exclusions | A cue followed by words that match no genre or theme is recorded as `unapplied` and reported as the `exclusion` note. It is never dropped silently. It carries across conversation turns. |
| Ordinary search | An unreadable exclusion makes the query structured (so it is disclosed, not treated as plain words) and suppresses meaning-based additions: only the planner's strict list is returned. |
| Strictness everywhere | Genre exclusions leave out titles with no genre information; theme exclusions leave out titles not yet classified. Now the default in ordinary search, Ask Helix (including follow-up turns) and intelligent collections. The gap is disclosed with `genre_gaps` ("Some titles list no genre, so I left them out…"). |
| Web and Android | The two disclosures have their own sentences in ordinary search and Ask Helix, on web and phone and tablet (they are not described as "metadata your library lacks"). |
| Not changed | Intelligence architecture, ranking, fusion constants, thresholds, model, provider code, the evaluator, the frozen set, admission decisions. Semantic and hybrid stay off by default. |

## Behaviour the member can rely on

- A supported exclusion (genre or theme, in English, Spanish, French or German; "without", "no", "not", "nothing", "excluding", "sin", "sans", "ohne", and the other cues above) is a hard filter applied before ranking, counting and paging. Nothing re-adds it: not fusion, not a Films view, not a page offset.
- If Helix cannot read what you want left out, it says so and does not add inferred results.
- If a title cannot be checked against your exclusion because its metadata is missing, it is left out, and Helix says that some titles were.
- Only you can take an exclusion back (remove its chip, or say so in a follow-up). Relaxation hints are suggestions and are never applied automatically.
- Hidden libraries never affect results, counts or notices (the existing delete-hidden oracle still holds; a new test checks it for exclusion queries).

## Verification

- `tests/intelExclusions.test.ts`: 31 tests. 22 of them fail on the previous code and all pass now. Coverage: single, multiple and repeated exclusions; contractions and "nothing set in a war"; Spanish, French and German expressions; combined genre and theme requests; missing genre metadata; hidden-library isolation; candidate starvation; fusion with a serving provider (hash control) never returning an excluded genre or anything out of scope; Ask Helix; conversation refinement (accumulate, take back, carry the unreadable note); collections strictness.
- Web: one new test for the two disclosures. Android: unit test for the wording and a UI test on the phone Search screen.
- Full suites and the 40 release gates were re-run on the final revision (see the Wave VIII closure record).

## Known limits

- Exclusion words in Italian and Portuguese are understood as cues, but genre words are only mapped in English, Spanish, French and German; an Italian or Portuguese exclusion of a genre is therefore disclosed as unreadable, not guessed.
- "war films without war" drops the contradictory positive genre (as before) and returns everything else; it is not treated as an error.
- Genre and theme vocabulary is fixed (the existing mapping and taxonomy); an excluded thing outside it ("clowns") is disclosed, not enforced.
