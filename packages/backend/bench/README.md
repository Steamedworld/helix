# Helix discovery benchmark

Reproducible evaluation of search and recommendation, built before any intelligence feature was enabled.
Run: `pnpm --filter @helix/backend bench:discovery` (add `--plumbing` to exercise the model-backed pipeline with a
test-only embedder). Reports are written to `bench/out/` (gitignored).

## What is frozen

* `corpus.ts` + `vocab.ts`: 620 fictional items (480 public, 140 in a hidden library), four languages (en, es, fr, de),
  original-language titles (including CJK), rich/partial/sparse metadata, ambiguous titles. Seeded; no external data.
* `queries.ts`: 194 queries in 13 categories, judged by construction (an item is relevant to a theme only when its
  stored overview actually expresses it; sparse items are not judged, because nothing could be inferred).
* `frozen.v1.json` holds SHA-256 hashes of corpus and queries; `queries.v1.json` is the readable query set. A test fails if
  either changes without the version being bumped.
* `metrics.ts`: nDCG@10 (gain 2^g-1), Recall@50, MRR, success@1, seeded paired bootstrap, Kendall tau.
  Metrics were fixed before any candidate was compared.

## Splits (no tuning on the acceptance set)

Per category, queries are assigned deterministically: positions 0-4 `dev`, 5-6 `calibration`, 7-9 `heldout`.
`dev` is for development. `calibration` is the only data used to choose a parameter (the fusion weight).
`heldout` is read once per candidate to apply the admission rule and is never used for tuning.

## Systems

* **B0** the shipped search (AND-ed FTS5 with global BM25) and metadata-only similar titles.
* **B1** strong lexical (OR semantics, stopwords, light stemming, scope-local BM25). The baseline the admission rule uses.
* **semantic** exact scoped vector search. **hybrid** weighted reciprocal-rank fusion of B1 and semantic.

## Admission rule (preregistered)

Held-out thematic + negation queries: hybrid minus B1 nDCG@10 >= +0.10 absolute with the 95% paired-bootstrap CI
excluding zero, AND held-out known-item nDCG@10 regression <= 0.02, AND the security and resource gates.
Meeting it makes a model ELIGIBLE for admission; enabling intelligence by default is a separate owner decision.

## Statuses

`NOT_RUN`: no embedding provider configured; real-model performance is BLOCKED until the owner installs a model
(see `INSTALL_MODEL.md`). `PLUMBING_ONLY`: the test hashing embedder was used; it has no semantic understanding and
its numbers are never evidence of semantic quality (it also serves as a negative control: the rule must not pass it).

## Delete-hidden oracle

The runner builds a second database that never contained the hidden library and requires every search output over the
public scope to be identical (same ids, same order) to the database that did. B0 is measured as well, so any influence
of hidden rows on the shipped global BM25 ranking would show as tau < 1.

## Limitations (reported with every result)

Template-generated descriptions are easier and more regular than real ones; the corpus checks plumbing, isolation,
multilingual handling and the relative behaviour of the systems, not real-library quality. The held-out split has 44
queries (about 23 thematic/negation), so confidence intervals are wide. A real model run and the owner's optional
review sample on a real library are needed for external validity.

## Real library (owner-authorised only)

`export-real-library.ts` refuses to run without `--confirm-owner-authorized`. It runs locally, reads the database
read-only, exports only metadata of this Home's own movie and show libraries (no Trusted Home catalogs, no
`other`/`photos`/`music` libraries), writes only under the repository's gitignored `data/` directory, and never contains
paths, users, histories, credentials or subtitles. Titles stay in the file, which therefore must not leave the machine.
