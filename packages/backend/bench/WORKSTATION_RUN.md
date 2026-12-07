# Wave VIII-R: workstation run sheet (installed e5-small fp32 only; nothing downloaded or installed)

For the person or session that has the HP EliteDesk workstation. Every step uses only what is already installed, loopback only,
at `nice -n 19`, and signals only processes it starts. Do not touch other projects' processes. Replace `$M` with the model directory
and `$R` with the repository checkout. Output goes to a gitignored `data/wave-viii-r/` and only aggregates are shared.

1. **Provenance manifest:** model revision `614241f6…`, SHA-256 of `onnx/model.onnx`, `pip list` versions of onnxruntime/tokenizers/numpy, `lscpu` flags (AVX2/FMA yes, AVX-512/VNNI no). Record, do not change.
2. **Independent model check:** `nice -n 19 python3 -I $R/packages/backend/bench/embed-server/direct_check.py --model-dir $M --onnx onnx/model.onnx --probes <probes.json> --out data/wave-viii-r/direct.json --threads 1`
3. **Lifecycle measurement** (the real model): start `server.py --model-dir $M --pooling mean --onnx onnx/model.onnx --port 18089 --idle-seconds 20 --request-timeout 30` under `strace -f -e trace=connect` and record, with `/v1/status` and `/proc` (supervisor + worker + the Helix process, **summed**):
   - RSS unloaded; time from first request to `ready` (load time); RSS ready; time for a batch of 8 documents (this is the **max in-flight batch completion time** for the governor); a 1-query latency
   - RSS after idle unload (should return to the unloaded figure)
   - egress check: the strace connect filter must print nothing non-loopback
4. **Diagnosis (dev and calibration queries only, never held-out):** `HELIX_BENCH_EMBED_ENDPOINT=http://127.0.0.1:18089 HELIX_BENCH_EMBED_MODEL=local nice -n 19 pnpm --filter @helix/backend exec tsx bench/diagnose.ts --out data/wave-viii-r/diag`
5. **Fresh evaluation, exactly once** (after step 4 has fixed the document and query forms; refuses a second run and a changed set): `... tsx bench/fresh/evaluate.ts --out data/wave-viii-r/fresh-eval --doc-form <helix|plain> --query-form <stripped|raw>`
6. **Governor measurements, read-only:** `/proc/pressure/cpu` and `/proc/loadavg` samples every 10 s for 10 minutes while the machine is in its normal use (informs finding 6 in MODEL_LIFECYCLE_AND_GOVERNOR.md). FFmpeg contention benchmark only if the 1-minute load is below 1.0; otherwise NOT_RUN.

Never: install or download anything, change sleep or system settings, reboot, run the soak, run the metadata export against a real Home, or search for a media database.
