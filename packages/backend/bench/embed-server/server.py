#!/usr/bin/env python3
"""Local OpenAI-compatible /v1/embeddings server for ONNX encoder models (e5, bge) with a real model lifecycle.

Owner-run, loopback only. Reads files from --model-dir only; no downloads. Standard library only in the supervisor.

LIFECYCLE (Wave VIII-R). Two processes, so that unloading actually returns the memory to the operating system:
  * the SUPERVISOR (this process) owns the port and is tiny: it never imports numpy or onnxruntime;
  * the WORKER (a child process of this same file, --worker) imports onnxruntime, loads the model and embeds.
  States: unloaded -> loading -> ready -> unloaded. The model loads ON DEMAND (first request; --eager loads at start).
  After --idle-seconds without work the supervisor terminates the worker: the model, the ORT arena and the tokenizer all
  leave memory with the process (0 = never unload). Python-level `del` does not return memory to the OS; a process exit does.
  A request that arrives while the model is not ready is answered AT ONCE with 503 {"error":"loading"} (and starts the load),
  so the caller falls back to lexical search instead of waiting; callers retry later.

BOUNDS. One inference at a time (the worker is single-threaded by design); at most --max-queue requests may wait, any more
get 429 {"error":"busy"} immediately. Body <= 1 MiB, <= 32 inputs, each input <= 8000 characters and truncated to 512 tokens.
A queued request whose client has already disconnected is dropped before it is dispatched. An inference already running cannot
be interrupted by ORT, so cancellation is BOUNDED COMPLETION: after --request-timeout seconds the supervisor kills the worker
(the hard cancel), answers 504, and the next request reloads the model. Worst-case in-flight completion is therefore
--request-timeout plus the kill.

SHUTDOWN. SIGTERM/SIGINT: stop accepting, kill the worker, exit 0. The worker also exits when its parent dies (stdin EOF).

STATUS. GET /v1/status answers state, idle time, queue, counters and the resident memory of the supervisor and the worker
(from /proc, Linux) and never loads the model.

Network: onnxruntime (verified on 1.32.0) sends telemetry to Microsoft from native code whenever a session is created, and
disable_telemetry_events() does NOT stop it. ORT_DISABLE_TELEMETRY=1 does, and it must be set before onnxruntime is imported,
so this file forces it first (the worker inherits it). Qualification still verifies zero non-loopback connections with strace
(see INSTALL_MODEL.md, "Egress check"); never rely on this comment alone.
Helix applies model-specific prefixes before calling; this server does not add any.
STATUS: run against intfloat/multilingual-e5-small @ 614241f6 on the owner's workstation (Wave VIII-Q); lifecycle added in VIII-R.
"""
import os
# Must precede any onnxruntime import (see the docstring). Forced, not defaulted: an inherited "0" must not re-enable it.
os.environ["ORT_DISABLE_TELEMETRY"] = "1"
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["DO_NOT_TRACK"] = "1"
import argparse, json, select, signal, socket, subprocess, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_BODY, MAX_INPUTS, MAX_CHARS = 1_048_576, 32, 8000


def rss_bytes(pid):
    """Resident set size of a process from /proc (Linux); None if unavailable."""
    try:
        with open(f"/proc/{pid}/status") as f:
            for line in f:
                if line.startswith("VmRSS:"):
                    return int(line.split()[1]) * 1024
    except OSError:
        return None
    return None


# ------------------------------------------------------------------------------------------------ worker
def worker_main(a):
    """Child process: load the model, then answer JSON-line requests on stdin/stdout until stdin closes."""
    if a.test_fake_worker:  # TEST ONLY: deterministic vectors, optional delay and memory ballast; no model, no onnxruntime
        import hashlib
        ballast = bytearray(b"\x01") * (int(os.environ.get("HELIX_FAKE_BALLAST_MB", "0")) * 1048576)
        time.sleep(float(os.environ.get("HELIX_FAKE_LOAD_SECONDS", "0")))
        def embed(texts):
            time.sleep(float(os.environ.get("HELIX_FAKE_INFER_SECONDS", "0")) * len(texts))
            out = []
            for t in texts:
                h = hashlib.sha256(t.encode()).digest()
                v = [(h[i % 32] - 127.5) / 127.5 for i in range(8)]
                n = sum(x * x for x in v) ** 0.5 or 1.0
                out.append([x / n for x in v])
            return out
        _keep = ballast  # held for the process lifetime so RSS reflects it
    else:
        import numpy as np
        import onnxruntime as ort
        from tokenizers import Tokenizer
        cands = (a.onnx,) if a.onnx else ("onnx/model_quantized.onnx", "onnx/model.onnx", "model.onnx")
        onnx_path = next((os.path.join(a.model_dir, c) for c in cands if os.path.isfile(os.path.join(a.model_dir, c))), None)
        if not onnx_path:
            print(json.dumps({"fatal": "no ONNX model found under --model-dir"}), flush=True); return 3
        opts = ort.SessionOptions(); opts.intra_op_num_threads = a.threads; opts.inter_op_num_threads = 1
        sess = ort.InferenceSession(onnx_path, opts, providers=["CPUExecutionProvider"])
        tok = Tokenizer.from_file(os.path.join(a.model_dir, "tokenizer.json"))
        tok.enable_truncation(max_length=512); tok.enable_padding()
        input_names = {i.name for i in sess.get_inputs()}
        def embed(texts):
            enc = tok.encode_batch(texts)
            ids = np.array([e.ids for e in enc], dtype=np.int64)
            mask = np.array([e.attention_mask for e in enc], dtype=np.int64)
            feeds = {"input_ids": ids, "attention_mask": mask}
            if "token_type_ids" in input_names: feeds["token_type_ids"] = np.zeros_like(ids)
            hidden = sess.run(None, feeds)[0]
            if a.pooling == "cls":
                v = hidden[:, 0, :]
            else:
                m = mask[:, :, None].astype(np.float32)
                v = (hidden * m).sum(1) / np.maximum(m.sum(1), 1e-9)
            v = v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-12)
            return v.astype(np.float32).tolist()
    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:  # EOF = the supervisor is gone or asked us to stop
        try:
            req = json.loads(line)
            print(json.dumps({"id": req["id"], "vectors": embed(req["texts"])}), flush=True)
        except Exception as e:  # never echo inputs
            print(json.dumps({"id": req.get("id") if isinstance(req, dict) else None, "error": type(e).__name__}), flush=True)
    return 0


# ------------------------------------------------------------------------------------------------ supervisor
class Supervisor:
    def __init__(self, a):
        self.a = a
        self.cv = threading.Condition()
        self.state = "unloaded"        # unloaded | loading | ready | stopping
        self.proc = None
        self.busy = False              # one inference at a time
        self.waiting = 0
        self.last_activity = time.monotonic()
        self.load_started = 0.0
        self.last_load_ms = None
        self.seq = 0
        self.c = dict(served=0, rejected_busy=0, rejected_loading=0, timeouts=0, dropped_disconnected=0, loads=0, unloads=0, crashes=0, load_failures=0)

    # -- lifecycle
    def _spawn(self):
        cmd = [sys.executable, os.path.abspath(__file__), "--worker", "--model-dir", self.a.model_dir or "", "--pooling", self.a.pooling or "mean",
               "--threads", str(self.a.threads)] + (["--onnx", self.a.onnx] if self.a.onnx else []) + (["--test-fake-worker"] if self.a.test_fake_worker else [])
        return subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=sys.stderr, text=True, bufsize=1)

    def start_load(self):
        with self.cv:
            if self.state != "unloaded": return
            self.state = "loading"; self.load_started = time.monotonic(); self.c["loads"] += 1
        threading.Thread(target=self._load, daemon=True).start()

    def _load(self):
        proc = None
        try:
            proc = self._spawn()
            # wait for the ready line, bounded by --load-timeout
            r, _, _ = select.select([proc.stdout], [], [], self.a.load_timeout)
            line = proc.stdout.readline() if r else ""
            if not line or not json.loads(line).get("ready"):
                raise RuntimeError("worker did not become ready")
            with self.cv:
                if self.state != "loading":   # stopped while loading
                    raise RuntimeError("stopped")
                self.proc = proc; self.state = "ready"; self.last_activity = time.monotonic()
                self.last_load_ms = int((time.monotonic() - self.load_started) * 1000)
                self.cv.notify_all()
        except Exception:
            self._kill(proc)
            with self.cv:
                if self.state == "loading": self.state = "unloaded"; self.c["load_failures"] += 1
                self.cv.notify_all()

    def _kill(self, proc):
        if proc is None: return
        try:
            proc.stdin.close()
        except Exception: pass
        try:
            proc.terminate(); proc.wait(timeout=5)
        except Exception:
            try: proc.kill(); proc.wait(timeout=5)
            except Exception: pass

    def unload(self, reason):
        with self.cv:
            proc, self.proc = self.proc, None
            if self.state in ("ready", "loading"): self.state = "unloaded"; self.c["unloads"] += 1
        self._kill(proc)

    def idle_loop(self):
        while True:
            time.sleep(0.5)
            with self.cv:
                if self.state == "stopping": return
                idle = self.state == "ready" and not self.busy and self.waiting == 0 and self.a.idle_seconds > 0 and time.monotonic() - self.last_activity >= self.a.idle_seconds
                crashed = self.state == "ready" and self.proc is not None and self.proc.poll() is not None
            if idle: self.unload("idle")
            elif crashed:
                with self.cv: self.c["crashes"] += 1
                self.unload("crashed")

    # -- requests
    def embed(self, texts, client_sock):
        """Returns (http_status, body_dict)."""
        with self.cv:
            if self.state == "stopping": return 503, {"error": "stopping"}
            if self.state != "ready":
                self.c["rejected_loading"] += 1
                start = self.state == "unloaded"
        if self.state != "ready":
            if start: self.start_load()
            return 503, {"error": "loading", "state": "loading"}
        deadline = time.monotonic() + self.a.request_timeout
        with self.cv:
            if self.busy:
                if self.waiting >= self.a.max_queue:
                    self.c["rejected_busy"] += 1
                    return 429, {"error": "busy"}
                self.waiting += 1
                try:
                    while self.busy and self.state == "ready":
                        left = deadline - time.monotonic()
                        if left <= 0:
                            self.c["timeouts"] += 1
                            return 504, {"error": "timeout"}
                        self.cv.wait(timeout=min(left, 0.25))
                        if client_gone(client_sock):  # cancelled while queued: never dispatched
                            self.c["dropped_disconnected"] += 1
                            return 499, {"error": "cancelled"}
                finally:
                    self.waiting -= 1
            if self.state != "ready" or self.proc is None: return 503, {"error": "loading", "state": self.state}
            self.busy = True; self.seq += 1; rid = self.seq; proc = self.proc
        try:
            proc.stdin.write(json.dumps({"id": rid, "texts": texts}) + "\n"); proc.stdin.flush()
            r, _, _ = select.select([proc.stdout], [], [], max(0.0, deadline - time.monotonic()))
            if not r:
                # bounded completion: ORT cannot be interrupted, so the worker is killed (hard cancel) and reloads on demand
                with self.cv: self.c["timeouts"] += 1
                self.unload("timeout")
                return 504, {"error": "timeout"}
            line = proc.stdout.readline()
            if not line: raise RuntimeError("worker exited")
            res = json.loads(line)
            if res.get("id") != rid or "vectors" not in res: raise RuntimeError("worker error")
            with self.cv: self.c["served"] += 1
            return 200, {"vectors": res["vectors"]}
        except Exception:
            with self.cv: self.c["crashes"] += 1
            self.unload("crashed")
            return 502, {"error": "unavailable"}
        finally:
            with self.cv:
                self.busy = False; self.last_activity = time.monotonic(); self.cv.notify_all()

    def status(self):
        with self.cv:
            w = self.proc.pid if self.proc is not None and self.proc.poll() is None else None
            sup, wk = rss_bytes(os.getpid()), (rss_bytes(w) if w else None)
            return {"state": self.state, "idleSeconds": round(time.monotonic() - self.last_activity, 1), "idleUnloadSeconds": self.a.idle_seconds,
                    "inFlight": 1 if self.busy else 0, "queued": self.waiting, "maxQueue": self.a.max_queue, "requestTimeoutSeconds": self.a.request_timeout,
                    "lastLoadMs": self.last_load_ms, "counters": dict(self.c), "model": os.path.basename(self.a.onnx or "model"),
                    "rssBytes": {"supervisor": sup, "worker": wk, "total": (sup or 0) + (wk or 0)}}


def client_gone(sock):
    try:
        r, _, _ = select.select([sock], [], [], 0)
        return bool(r) and sock.recv(1, socket.MSG_PEEK) == b""
    except OSError:
        return True


SUP = None


class H(BaseHTTPRequestHandler):
    def log_message(self, *args): pass  # never log request bodies
    def do_GET(self):
        if self.path == "/v1/status": return self._send(200, SUP.status())
        self._send(404, {"error": "not found"})
    def do_POST(self):
        if self.path != "/v1/embeddings": return self._send(404, {"error": "not found"})
        n = int(self.headers.get("content-length", "0") or 0)
        if n <= 0 or n > MAX_BODY: return self._send(413, {"error": "bad size"})
        try:
            body = json.loads(self.rfile.read(n)); inp = body["input"]
            inp = [inp] if isinstance(inp, str) else inp
            if not inp or len(inp) > MAX_INPUTS or not all(isinstance(t, str) and len(t) <= MAX_CHARS for t in inp): raise ValueError
        except Exception: return self._send(400, {"error": "invalid request"})
        code, res = SUP.embed(inp, self.connection)
        if code != 200:
            return self._send(code, res, retry=2 if res.get("error") == "loading" else None)
        self._send(200, {"object": "list", "data": [{"object": "embedding", "index": i, "embedding": v} for i, v in enumerate(res["vectors"])], "model": "local"})
    def _send(self, code, obj, retry=None):
        try:
            b = json.dumps(obj).encode(); self.send_response(code)
            self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b)))
            if retry: self.send_header("retry-after", str(retry))
            self.end_headers(); self.wfile.write(b)
        except OSError:
            pass  # the client went away


def main():
    global SUP
    p = argparse.ArgumentParser()
    p.add_argument("--model-dir"); p.add_argument("--pooling", choices=["mean", "cls"])
    p.add_argument("--port", type=int, default=8089)
    p.add_argument("--threads", type=int, default=1)
    p.add_argument("--onnx", help="ONNX file inside --model-dir to load (default: model_quantized, then model.onnx)")
    p.add_argument("--idle-seconds", type=float, default=300, help="unload the model after this long without work (0 = never)")
    p.add_argument("--max-queue", type=int, default=4); p.add_argument("--request-timeout", type=float, default=30)
    p.add_argument("--load-timeout", type=float, default=120); p.add_argument("--eager", action="store_true", help="load the model at start instead of on demand")
    p.add_argument("--worker", action="store_true", help=argparse.SUPPRESS); p.add_argument("--test-fake-worker", action="store_true", help=argparse.SUPPRESS)
    a = p.parse_args()
    if a.onnx and (os.path.isabs(a.onnx) or ".." in a.onnx.split("/")): raise SystemExit("--onnx must be a relative path inside --model-dir")
    if not a.test_fake_worker and (not a.model_dir or not a.pooling): raise SystemExit("--model-dir and --pooling are required")
    if a.worker: sys.exit(worker_main(a))
    SUP = Supervisor(a)
    srv = ThreadingHTTPServer(("127.0.0.1", a.port), H); srv.daemon_threads = True
    threading.Thread(target=SUP.idle_loop, daemon=True).start()
    def stop(*_):
        with SUP.cv: SUP.state = "stopping"; SUP.cv.notify_all()
        SUP.unload("shutdown")
        threading.Thread(target=srv.shutdown, daemon=True).start()
    signal.signal(signal.SIGTERM, stop); signal.signal(signal.SIGINT, stop)
    if a.eager: SUP.start_load()
    try: srv.serve_forever()
    finally: SUP.unload("shutdown"); srv.server_close()


if __name__ == "__main__":
    main()
