# Wave VIII-R: model runtime lifecycle and resource governor findings

Status labels used below: PASS, FAIL, BLOCKED, NOT_RUN, DEFERRED, NOT_ADMITTED. Nothing here enables semantic retrieval. multilingual-e5-small stays NOT_ADMITTED; the provider seam, the installed model and the runtime stay as they are.

## 1. Model server lifecycle (`bench/embed-server/server.py`)
The local embedding server is now two processes. A tiny **supervisor** owns the loopback port and never imports numpy or onnxruntime. A **worker** child loads the model and answers one request at a time. Unloading means ending the worker, because a Python `del` does not return memory to the operating system; a process exit does.

| Requirement | How it is met | Evidence |
|---|---|---|
| On-demand loading | The first request is answered **at once** with `503 loading` (and `Retry-After`) and starts the load; `--eager` loads at start | `tests/modelServerLifecycle.test.ts`: 503 in under 400 ms, state moves to `ready` |
| Idle unload that really releases resources | After `--idle-seconds` (default 300; 0 = never) the supervisor ends the worker | Same test, with an 80 MB ballast in the worker: worker RSS 80+ MB while loaded, worker gone and total RSS down by 60+ MB after idle |
| Bounded concurrency | One inference at a time, at most `--max-queue` waiting (default 4); the next request gets `429 busy` immediately; a queued request whose client left is dropped before it is dispatched | Test: 429 over the bound, `rejected_busy` counted |
| Cancellation, or bounded completion | ORT cannot interrupt a running inference, so this is **bounded completion, not active cancellation**: after `--request-timeout` (default 30 s) the supervisor kills the worker, answers `504`, and the next request reloads | Test: stuck inference killed at 2 s, state `unloaded`, next request reloads |
| Clean provider shutdown | SIGTERM/SIGINT: stop accepting, kill the worker, exit 0; the worker also exits when its parent dies (stdin EOF) | Test: exit code 0, worker pid gone |
| Honest loading/unavailable states | `GET /v1/status` reports state, idle time, queue, counters, last load time and RSS of supervisor and worker, and never loads the model | Test |
| Immediate lexical fallback | Helix maps 503 to `ProviderError('loading')` and 429 to `busy`; search answers from strong lexical with `degraded: semantic_loading` / `semantic_busy`; **neither trips the circuit breaker** (a real fault still does) | `tests/intelModelLifecycle.test.ts`, `tests/intelligenceDiscovery.test.ts` |
| Indexing while the model wakes | A `loading`/`busy` answer is recorded as the reason, retried after 3 s, and never counted as a failure | `tests/intelligenceDiscovery.test.ts` |
| ORT telemetry mitigation retained | `ORT_DISABLE_TELEMETRY=1` is forced before any onnxruntime import, now inside the worker; the regression was updated and still fails if the order is wrong or the supervisor imports onnxruntime | `tests/intelSecurityAdversarial.test.ts` |

Worst-case in-flight completion on the server side is `--request-timeout` plus the kill. On the Helix side a query waits at most 3 s and an indexing batch at most 30 s (provider defaults).

**Measured with the real model: NOT_RUN** (needs the workstation). The figures above come from the built-in fake worker, which proves the lifecycle mechanics and says nothing about e5-small load time or memory.

### Combined resource accounting
Measure the **total** overhead, not one process: Helix backend RSS plus supervisor RSS plus worker RSS (plus the SQLite file). `/v1/status` returns the supervisor and worker figures and their sum; the Helix process is added from `/proc`. Helix's own Control screen does not yet show the model server's state or memory, because the server is the administrator's separate process; that is a known gap, not a hidden one.

### 600 MB budget and quantization
The 600 MB budget is **not satisfied by the fp32 model**: the fp32 weights alone are about 470 MB on disk, before the ONNX Runtime arena, tokenizer and Python. The int8 artifact that was tried is built for AVX-512 VNNI, which the workstation CPU (AVX2 and FMA only) lacks, so it is **not admitted**. No other inference runtime is used.
Recommendation for a hardware-compatible candidate (**no download or install performed; needs your approval**):
1. Preferred: quantize the already-installed fp32 file locally with `onnxruntime.quantization.quantize_dynamic` (per-channel, `reduce_range=True`, which is the AVX2-safe setting). It uses the installed runtime and downloads nothing, but needs the `onnx` Python package; I have not checked whether it is installed on the workstation.
2. Alternative: an int8 artifact published for AVX2 CPUs, which would be a new download.
Either way the candidate must pass the unchanged benchmark acceptance rule. Because the fp32 model already fails that rule, quantizing cannot make it pass; this is only worth doing if the model is re-evaluated for another reason, so it is low priority.

## 2. Resource governor
Decision order is now: **playback/transcoding, then memory, then indexing window, then load**. Playback and load protection follow the administrator's `pauseWhenBusy` switch; memory protection does not (see finding 4).

| # | Finding | Status |
|---|---|---|
| 1 | The default stays conservative (`low`: load ceiling 0.5 per core, 2.0 on this 4-core machine). I did **not** raise it to make indexing run. | PASS (unchanged) |
| 2 | The indexing window **never overrides** resource protection: both the window and the load ceiling must allow a run. Covered by a test. | PASS |
| 3 | A hold that arrives **mid-batch** lets that one batch finish and starts no further batch. This is **not active cancellation**: the in-flight batch (at most 8 documents on `low`) is kept. Its duration is bounded by the provider's batch timeout (30 s) and, server-side, by the request timeout (30 s). Covered by a test with a deliberately slow provider. | PASS (bounded completion) |
| 4 | New: **memory safety hold.** Indexing holds while available memory is below the profile floor (1.5 GB for `low` and `balanced`, 2 GB for `high`), under every policy, inside the window, and even with `pauseWhenBusy` off. Reported as "Paused: this machine is low on memory". | PASS |
| 5 | Finding: setting `pauseWhenBusy` to off disables the playback and load holds (memory still holds). That is the administrator's explicit opt-out. Recommendation: keep it, but warn in Control when it is off. Not changed. | OPEN (recommendation) |
| 6 | Shared workstation: the load average includes every unrelated process. On this workstation it sits at 7 to 12, so the `low` ceiling of 2.0 would almost never allow indexing. A load average cannot tell Helix's neighbours from Helix. Linux pressure-stall information (`/proc/pressure/cpu`) measures time tasks actually waited for a CPU and is a better signal for a shared machine. **Not implemented; needs measurement on the workstation first.** | OPEN, measurement NOT_RUN |
| 7 | Policies: *shared workstation* = `low`, default hours, indexing mostly held (accept it, or run a short quiet-hours window and let the load ceiling decide); *scheduled quiet hours* = `low` plus a window, still subject to load, memory and playback; *dedicated server* = `balanced` or `high` with no window. None of these relaxes playback or memory protection. | Documented |
| 8 | Bounded FFmpeg transcode contention benchmark | NOT_RUN unless the workstation reaches load < 1.0 (the existing condition); no other project's process is touched |
