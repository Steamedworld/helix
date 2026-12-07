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
pip install onnxruntime tokenizers numpy      # in a virtualenv you control, pinned by SHA-256
python bench/embed-server/server.py --model-dir ~/models/multilingual-e5-small --pooling mean --port 8089 --threads 1
```
The server binds 127.0.0.1, reads files only from `--model-dir`, limits request size and concurrency, and answers
`/v1/embeddings`. `--onnx onnx/<file>.onnx` picks a specific weights file (for example the official int8 build).
**Lifecycle (Wave VIII-R).** The server is a supervisor plus a worker process. The model loads **on demand**: the first request gets
`503 loading` at once (Helix then answers from lexical search and says so), and the load runs in the background. After
`--idle-seconds` (default 300, 0 = never) without work the worker process is ended, which really returns its memory; `--eager`
loads at start. At most `--max-queue` (default 4) requests wait, more get `429 busy`; a request longer than `--request-timeout`
(default 30 s) gets `504` and the worker is killed (an inference cannot be interrupted, so this is bounded completion, not
cancellation) and reloads on the next request. `GET /v1/status` shows state, queue, counters and the RSS of both processes
and never loads the model. SIGTERM shuts down cleanly. Pass `--onnx onnx/model.onnx` explicitly on CPUs without AVX-512 VNNI:
the default prefers `model_quantized.onnx`, which is built for VNNI and is not admitted.

Qualified in Wave VIII-Q against multilingual-e5-small @ `614241f622f53c4eeff9890bdc4f31cfecc418b3` (MIT).

**Telemetry.** onnxruntime 1.32.0 contacts `mobile.events.data.microsoft.com` from native code every time a session is
created; `disable_telemetry_events()` does not stop it. `ORT_DISABLE_TELEMETRY=1` does, and it must be set before
onnxruntime is imported. `server.py` forces it (with `HF_HUB_OFFLINE=1`) as its first statement. Any other launcher must
do the same.

**Egress check (required before qualification evidence counts).** Run the server under
`strace -f -e trace=connect -o /tmp/embed.strace python bench/embed-server/server.py ...`, send a few requests, stop it, and confirm
`grep -v -E 'sin_addr=inet_addr\("127\.|AF_UNIX|sin6_addr=inet_pton\(AF_INET6, "::1"' /tmp/embed.strace | grep connect` prints nothing.
In Wave VIII-Q this check found 7 telemetry connections before the fix, then 0 in 12 traced runs.

Any other OpenAI-compatible local server (llama.cpp `--embedding`, a TEI container) also works if it serves the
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
