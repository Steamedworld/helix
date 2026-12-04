# Installing an embedding model (owner-controlled)

Helix never downloads a model and Helix Control has no download button. To run the real-model benchmark, or to use
semantic search, YOU place the model files and start a local provider bound to loopback. Nothing here is automatic.

Candidates (evaluation only, not admitted until the benchmark and your decision):

| Profile id | Upstream | Dims | Query prefix | Document prefix | Pooling |
|---|---|---|---|---|---|
| `multilingual-e5-small` (first) | `intfloat/multilingual-e5-small` | 384 | `query: ` | `passage: ` | mean |
| `bge-small-en-v1.5` (English comparison) | `BAAI/bge-small-en-v1.5` | 384 | `Represent this sentence for searching relevant passages: ` | none | CLS |

Helix applies the prefixes itself. Those values, the dimensions, the licence (both are expected to be MIT) and the file
checksums come from my knowledge of the model cards and are UNVERIFIED: the cloud environment could not reach the model
hub. Verify them yourself first (step 2); do not trust this table.

## 1. Fetch the files yourself (on the workstation, from the official repository)

You need, per model: `config.json`, `tokenizer.json`, and the ONNX weights (`onnx/model.onnx`, or a quantised variant if the
repository offers one). Download them with your browser or `huggingface-cli download <upstream> --local-dir <dir>`, into a
directory outside the Helix repository, e.g. `~/models/multilingual-e5-small`.

## 2. Verify

```
bench/embed-server/verify-model.sh ~/models/multilingual-e5-small
```
It prints SHA-256 of every file and the model card's `license:` line and `hidden_size` (dimension) so you can compare with
the model page. Record the weights' SHA-256: it becomes `modelSha256` in Helix settings so a changed file changes the
model key and forces re-indexing.

## 3. Start the provider (loopback only)

```
pip install onnxruntime tokenizers numpy      # in a virtualenv you control
python bench/embed-server/server.py --model-dir ~/models/multilingual-e5-small --pooling mean --port 8089
```
The server binds 127.0.0.1, reads files only from `--model-dir`, makes no outbound connections, limits request size
and concurrency, and answers `/v1/embeddings`. (Status: written but NOT yet run against a real model: BLOCKED until you
place one.) Any other OpenAI-compatible local server (llama.cpp `--embedding`, a TEI container) also works if it serves the
same model and you confirm the prefixes are not applied twice.

## 4. Benchmark

```
HELIX_BENCH_EMBED_ENDPOINT=http://127.0.0.1:8089 HELIX_BENCH_EMBED_PROFILE=multilingual-e5-small \
HELIX_BENCH_EMBED_MODEL=multilingual-e5-small HELIX_BENCH_EMBED_SHA256=<weights sha256> \
pnpm --filter @helix/backend bench:discovery
```

## 5. Use it in Helix

Helix Control → Intelligence (or `PUT /api/v1/admin/intelligence/settings`): profile, `http://127.0.0.1:8089`, model name,
sha256. Intelligence stays off until you enable it. A provider on another machine needs an explicit LAN approval of that
exact endpoint and IP, with the disclosure recorded.
