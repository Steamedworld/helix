# Wave VIII-R: workstation results (real multilingual-e5-small, fp32)

Run on the owner's HP EliteDesk (i5-7500T, AVX2 and FMA, no AVX-512 or VNNI), read-only apart from `data/wave-viii-r/`, loopback only, `nice -n 19` and idle I/O class. Nothing was downloaded or installed; no other process was touched. Full files stay on the workstation in `data/wave-viii-r/` (gitignored); SHA-256 values are in section 8. Held-out split, `bench/run.ts`, the soak and FFmpeg were **not** run.

## 1. Provenance
Model `intfloat/multilingual-e5-small` at `614241f622f53c4eeff9890bdc4f31cfecc418b3`. All 12 model files were re-hashed and equal the Wave VIII-Q values that were matched against the hub tree. `onnx/model.onnx` (fp32): 470,268,510 bytes, SHA-256 `ca456c06b3a9505ddfd9131408916dd79290368331e7d76bb621f1cba6bc8665`. Python 3.12.13, onnxruntime 1.32.0, tokenizers 0.23.3, numpy 2.5.5.

## 2. Is the model or the integration at fault? The model output is correct
| Check | Result |
|---|---|
| Direct ONNX vs Helix provider vs model server, 24 probes | minimum cosine **0.99999994** |
| Padding and batching invariance | minimum cosine 0.99999988 |
| Document length | mean 48 tokens, p95 90, max 108; none over 256, so **no truncation** |
| Semantic sanity probes (en, es, fr, de, cross-lingual) | **8 of 8** relevant-over-irrelevant |
| Egress (strace on connect/network) | **0** non-loopback connections (only 2 failed AF_UNIX lookups to nscd) |
The earlier failure is therefore a **model-quality-for-this-task** result, not a pipeline bug. (A first run reported the verification as NOT_RUN because the diagnosis sent 8 simultaneous queries to a server that allows 1 in flight plus 4 queued, so it correctly answered `busy`. The rerun with a queue of 8 gives the figures above; the model results were byte-identical.)

## 3. Diagnosis on dev and calibration queries only (480 documents, 56 queries; held-out never scored)
Baseline B1 (strong lexical): thematic 0.421, negation 0.416, negation with the exclusion applied as a structured predicate 0.522.
- **Negation cannot be done by vectors.** The negated query ("… but not Drama") is closer to the plain query (cosine 0.931) than a different theme is (0.867), and it still scores the Drama passage (0.852) above the Comedy one (0.821). Exclusions must be deterministic predicates, as already designed.
- **The shipped document form hurts e5.** Embedding the Helix knowledge document as shipped (credits and cast included, raw query) gives thematic **0.194** and negation 0.100, below B1. Overview-led forms do much better: best thematic 0.470 (overview plus genres, stripped query) and best negation 0.704 (title plus overview, negation as a predicate). Names are noise for themes.
- **Control.** The hashing negative control reaches 0.31 to 0.36 thematic and about 0.51 negation, so a large part of the negation gain is lexical, not meaning.
- **Theme separation on this synthetic corpus is almost absent**: mean similarity within a theme 0.8329 vs across themes 0.8286 (gap 0.004; hash control −0.005).
- **Overlap.** On paraphrased matches in the top 20, semantic found 125 and lexical 99 of 1,270; on literal-word matches lexical found 135 and semantic 47. The two are complementary, and an oracle best-of-both reaches only 0.448 thematic.

## 4. Fresh independent evaluation (run exactly once; the result is final)
Pre-registered in `bench/fresh/evaluate.ts` before any result: 44 hand-authored items, 45 queries, four languages; forms picked from dev/calibration only by a rule written before reading results (overview plus title documents, stripped queries). Two small mismatches are recorded: the evaluator cannot express overview-plus-genres (it is within 0.002 of the chosen form on the thematic and negation mean), and its "stripped" query differs slightly from the diagnosis's.

| System | thematic | negation | thematic+negation | known item | attribute |
|---|---|---|---|---|---|
| B0 shipped lexical | 0.000 | 0.000 | 0.000 | 1.000 | 0.000 |
| **B1 strong lexical (baseline)** | 0.165 | 0.158 | **0.163** | 1.000 | 0.000 |
| ASK deterministic planner | 0.338 | 0.360 | 0.344 | 1.000 | 0.000 |
| R2a = ASK with B1 fallback | 0.338 | 0.382 | **0.351** | 1.000 | 0.000 |
| CTL hash control fused with R2a | 0.431 | 0.441 | 0.434 | 1.000 | 0.285 |
| E5D e5 ranked directly | 0.614 | 0.296 | 0.521 | 1.000 | 0.191 |
| R2b = R2a fused with e5, hard predicates | 0.600 | 0.480 | **0.565** | 1.000 | 0.191 |

Pre-registered rule (thematic+negation gain over B1 at least +0.10 with the 95% interval above zero, and known-item loss at most 0.02):
- **R2a: PASS** (+0.188, CI 0.099 to 0.280). The deterministic pipeline alone, with no model, more than doubles B1 on paraphrase-heavy queries.
- **R2b: PASS** (+0.402, CI 0.308 to 0.499).
- **CTL: also PASS** (+0.271, CI 0.183 to 0.360). **The negative control passing means the rule, as I built this evaluation, cannot tell the model's contribution from the deterministic pipeline's**, because the control was fused with R2a, which passes by itself. The pass is therefore **not admission evidence for e5**. This is a design flaw in my pre-registered control, reported rather than hidden; the original frozen benchmark and its failed admission are unchanged.
- Embeddings over R2a: R2b minus R2a is +0.214 (CI 0.155 to 0.274). The more direct comparison, R2b minus the hash control, is +0.131 (not formally bootstrapped). On thematic queries alone e5 (0.614) clearly beats the control (0.431); on negation e5 alone is weak (0.296) and needs the predicates, as section 3 predicts.
- Attribute queries (decades) scored 0.000 for every lexical and planner system. That exposed a real defect in the shipped planner (section 5).
Limits: 45 queries, a small hand-authored set, written by the same team that wrote the planner's theme lexicon, no hidden-library scope. Treat the size of the planner's gain as indicative.

**Verdict: semantic/hybrid retrieval with e5-small stays NOT_ADMITTED.** No admission claim stands (the control is invalid, memory exceeds the budget, and the product's hybrid path was not what was tested). Deterministic discovery remains the admitted path.

## 5. Defect found and fixed because of this: Ask Helix ignored decades
"Films from the 1990s" produced an empty plan: the decade pattern counted the cue word's own regex group, shifting every index, so no decade ever parsed and the words were dropped silently. Fixed (plus "from the 1990s" now means in that decade), with a regression test. The fresh result above was produced before the fix and is not re-run.

## 6. Model lifecycle measurements (real model, supervisor plus worker summed from /proc)
First request answered `503` in 20 ms; ready 2.8 s later. Batch of 8 short documents 661 to 733 ms (observed, at load about 6); one query 15 to 18 ms; idle unload 20.4 s after the last request. Resident memory: unloaded **19.5 MiB**, ready **816 MiB**, after work 844 MiB, after idle unload **20.3 MiB** (worker gone, memory returned). Direct check peak 992 MB. SIGTERM clean, port freed, no stray process. **The 600 MB budget is not met by fp32** (816 to 844 MiB for the model server alone, before the Helix process). Combined accounting with the Helix process in the same run: NOT_RUN (no Helix process was running in that step).

## 7. Governor measurements (read-only, 61 samples over 10 minutes)
Load average (1 min): min 1.89, median 4.86, max 10.86; excluding the runs above: median 3.36, max 6.13. CPU pressure (`some` avg10): median 9.3% (excluding my runs 6.0%, max 28.7%); `full` 0.00 throughout. MemAvailable 15.2 to 21.4 GiB. The conservative `low` ceiling (2.0 on 4 cores) would have allowed indexing in almost none of these samples, even though CPU *pressure* stayed modest; that supports using a pressure signal on a shared workstation. Not implemented. FFmpeg contention benchmark: **NOT_RUN** (1-minute load never below 1.0).

## 8. SHA-256 (files under the workstation's `data/wave-viii-r/`, mode 600; the list is also saved there as `SHA256SUMS`)
```
10e9642df1e8274586fb9f88f498f36b8872ed19a1fb43d5513a29dc8ade2e28  model-provenance.json
e96ddf8515af5552e4575c1a33c88605b3ab187e9cf2f4d1d90c06487f1fe413  fresh-eval-form-rule.txt
6c55e4637fa996532305907e98d7d316b525706aa76875b90f25ad69af2ac97b  diag/diagnose-model.json
23e6c4534632b60a5afd7c80d5b9399f1f40b0038f3f4212c0b579b64982702e  diag/direct.json
862427fdef039f9b6b1edce1247f867ce61338a9e2deaa412f1a8e29dca357ab  diag/probes.json
14798cffd23d8ec14ad093cdc660c7ea23e159a46d9307657a345476174ec57f  diag/direct.strace
26634241bd30285fa76081a5fe78ed99eca9f0f5539a534f37f761f4c6f683a5  diag/server.strace
0f031def10e8693a14cce4bcc9f46b2ac3537c0f89f992b32b36d2183761b198  diag-rerun/diagnose-model.json
4f02ff0fe8ac7d4a0848e67dc651f97815e8275f999748f67df4e4dfa9384bbc  diag-rerun/server.strace
f009569a97da2a23674b8655f104a7b76a699153982a30bcc4aab022caf59e1d  lifecycle/lifecycle.json
1234e06dd1cab9892801012f4151925fa0a2d6c051aca8064b754fbd27ecd988  lifecycle/server.strace
48e2bce20b90711440dfa88b1be6c0f9c70736d1a3f23c5ba5c66bafcd8a8965  fresh-eval/evaluation.json
85bfa6074ad36bca005fbd82e55b5139da21a7545c242fe80a0e52b0ac3b2413  fresh-eval/NOTES.txt
9e599b74979de6a68eae716ed4a15e91eb5b6b8be97122852e6028e925373c72  fresh-eval.console.log
b0c96f1fa01958141bdd3df8c6484f7d5dc1f5094b22633455ddda58dd56c9b3  governor/samples.txt
```
