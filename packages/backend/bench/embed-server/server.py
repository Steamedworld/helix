#!/usr/bin/env python3
"""Minimal local OpenAI-compatible /v1/embeddings server for ONNX encoder models (e5, bge).

Owner-run, loopback only. Reads files from --model-dir only; makes no outbound connections; no downloads.
Request limits: body <= 1 MiB, <= 32 inputs, each input truncated to 512 tokens; one inference at a time.
Helix applies model-specific prefixes before calling; this server does not add any.
STATUS: written, not yet run against a real model (BLOCKED until the owner places model files).
"""
import argparse, json, os, threading
from http.server import BaseHTTPRequestHandler, HTTPServer
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

p = argparse.ArgumentParser()
p.add_argument("--model-dir", required=True)
p.add_argument("--pooling", choices=["mean", "cls"], required=True)
p.add_argument("--port", type=int, default=8089)
p.add_argument("--threads", type=int, default=2)
a = p.parse_args()

onnx_path = None
for cand in ("onnx/model_quantized.onnx", "onnx/model.onnx", "model.onnx"):
    if os.path.isfile(os.path.join(a.model_dir, cand)):
        onnx_path = os.path.join(a.model_dir, cand); break
if not onnx_path:
    raise SystemExit("no ONNX model found under --model-dir")
opts = ort.SessionOptions(); opts.intra_op_num_threads = a.threads; opts.inter_op_num_threads = 1
sess = ort.InferenceSession(onnx_path, opts, providers=["CPUExecutionProvider"])
tok = Tokenizer.from_file(os.path.join(a.model_dir, "tokenizer.json"))
tok.enable_truncation(max_length=512); tok.enable_padding()
input_names = {i.name for i in sess.get_inputs()}
lock = threading.Lock()

def embed(texts):
    enc = tok.encode_batch(texts)
    ids = np.array([e.ids for e in enc], dtype=np.int64)
    mask = np.array([e.attention_mask for e in enc], dtype=np.int64)
    feeds = {"input_ids": ids, "attention_mask": mask}
    if "token_type_ids" in input_names: feeds["token_type_ids"] = np.zeros_like(ids)
    with lock:
        hidden = sess.run(None, feeds)[0]
    if a.pooling == "cls":
        v = hidden[:, 0, :]
    else:
        m = mask[:, :, None].astype(np.float32)
        v = (hidden * m).sum(1) / np.maximum(m.sum(1), 1e-9)
    v = v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-12)
    return v.astype(np.float32)

class H(BaseHTTPRequestHandler):
    def log_message(self, *args): pass  # never log request bodies
    def do_POST(self):
        if self.path != "/v1/embeddings": return self._send(404, {"error": "not found"})
        n = int(self.headers.get("content-length", "0"))
        if n <= 0 or n > 1_048_576: return self._send(413, {"error": "bad size"})
        try:
            body = json.loads(self.rfile.read(n)); inp = body["input"]
            inp = [inp] if isinstance(inp, str) else inp
            if not inp or len(inp) > 32 or not all(isinstance(t, str) for t in inp): raise ValueError
        except Exception: return self._send(400, {"error": "invalid request"})
        vecs = embed(inp)
        self._send(200, {"object": "list", "data": [{"object": "embedding", "index": i, "embedding": v.tolist()} for i, v in enumerate(vecs)], "model": "local"})
    def _send(self, code, obj):
        b = json.dumps(obj).encode(); self.send_response(code)
        self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)

HTTPServer(("127.0.0.1", a.port), H).serve_forever()
