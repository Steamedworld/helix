#!/usr/bin/env python3
"""Wave VIII-R: verify the embedding model's direct output INDEPENDENTLY of Helix and of server.py.

Loads the already-installed ONNX model with onnxruntime and tokenizers from --model-dir (no download, no network, no
server, no Helix code), then:
  1. embeds probe texts one at a time (no padding) and writes the vectors, so the Helix/server path can be compared;
  2. checks padding/batching invariance (a text alone vs the same text inside a padded batch);
  3. reports token-length statistics and truncation for the supplied document texts;
  4. runs semantic sanity probes (English, Spanish, French, German, cross-lingual) with expected orderings.
Egress: ORT telemetry is forced off before the import (see server.py); verify with strace as in INSTALL_MODEL.md.
Usage: direct_check.py --model-dir DIR [--onnx onnx/model.onnx] --probes probes.json --out direct.json [--threads 1]
"""
import os
os.environ["ORT_DISABLE_TELEMETRY"] = "1"; os.environ["HF_HUB_OFFLINE"] = "1"; os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"; os.environ["DO_NOT_TRACK"] = "1"
import argparse, json
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

p = argparse.ArgumentParser()
p.add_argument("--model-dir", required=True); p.add_argument("--onnx", default="onnx/model.onnx")
p.add_argument("--probes", required=True); p.add_argument("--out", required=True); p.add_argument("--threads", type=int, default=1)
a = p.parse_args()
if os.path.isabs(a.onnx) or ".." in a.onnx.split("/"): raise SystemExit("--onnx must be relative to --model-dir")
o = ort.SessionOptions(); o.intra_op_num_threads = a.threads; o.inter_op_num_threads = 1
sess = ort.InferenceSession(os.path.join(a.model_dir, a.onnx), o, providers=["CPUExecutionProvider"])
tok = Tokenizer.from_file(os.path.join(a.model_dir, "tokenizer.json"))
names = {i.name for i in sess.get_inputs()}

def embed(texts, max_len=512):
    tok.enable_truncation(max_length=max_len); tok.enable_padding()
    enc = tok.encode_batch(texts)
    ids = np.array([e.ids for e in enc], dtype=np.int64); mask = np.array([e.attention_mask for e in enc], dtype=np.int64)
    feeds = {"input_ids": ids, "attention_mask": mask}
    if "token_type_ids" in names: feeds["token_type_ids"] = np.zeros_like(ids)
    h = sess.run(None, feeds)[0]
    m = mask[:, :, None].astype(np.float32)
    v = (h * m).sum(1) / np.maximum(m.sum(1), 1e-9)
    return (v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-12)).astype(np.float32)

probes = json.load(open(a.probes))
res = {"model_dir_onnx": a.onnx, "pooling": "mean", "normalised": True}
res["vectors"] = [embed([t])[0].tolist() for t in probes["texts"]]                      # one at a time: no padding
# padding invariance: the same texts embedded together with a much longer text
long = "passage: " + " ".join(["lorem"] * 400)
alone = np.array([embed([t])[0] for t in probes["texts"][:8]]); padded = embed(probes["texts"][:8] + [long])[:8]
res["padding_invariance_min_cosine"] = float(np.min(np.sum(alone * padded, axis=1)))
# token lengths and truncation for the supplied documents (these are the texts Helix embeds, with the passage prefix)
tok.no_truncation(); tok.no_padding()
L = np.array([len(tok.encode(t).ids) for t in probes.get("docs", [])]) if probes.get("docs") else np.array([0])
res["doc_tokens"] = {"n": int(len(L)), "mean": float(L.mean()), "p95": float(np.percentile(L, 95)), "max": int(L.max()), "over_512": int((L > 512).sum()), "over_256": int((L > 256).sum())}
# semantic sanity probes: (query, relevant passage, irrelevant passage); the relevant one must score higher
SANITY = [
 ("en", "how much protein should a female eat", "As a general guideline, the CDC's average requirement of protein for women ages 19 to 70 is 46 grams per day.", "Definition of summit for English Language Learners: the highest point of a mountain."),
 ("en", "a film about grief after losing a husband", "A widow learns to live with grief after the death of her husband in a remote village.", "A crew of thieves plans an impossible heist of a bank vault during a snowstorm."),
 ("en", "a story about being stranded and trying to survive", "After the shipwreck two sailors are marooned on an island and must find food and water to stay alive.", "A pianist prepares for a final concert in a crowded city."),
 ("es", "historias sobre el duelo", "Una viuda enfrenta la pérdida de su esposo y aprende a vivir con la tristeza.", "Un grupo de ladrones planea robar una bóveda."),
 ("fr", "histoires de vengeance", "Un homme cherche à se venger de ceux qui ont détruit sa famille.", "Deux amis traversent le pays pour un week-end de vacances."),
 ("de", "Geschichten über Einsamkeit", "Ein alter Mann lebt allein in einem Bergdorf und spricht wochenlang mit niemandem.", "Eine Bande plant einen Überfall auf einen Tresor."),
 ("cross", "duelo tras la muerte de su esposo", "A widow mourns her husband and slowly rebuilds her life.", "A chef opens a restaurant in a coastal town."),
 ("cross", "histoire de braquage", "A crew of thieves plans an elaborate bank heist.", "A teenager spends the summer at her grandmother's farm."),
]
res["sanity"] = []
for lang, q, good, bad in SANITY:
    v = embed(["query: " + q, "passage: " + good, "passage: " + bad])
    res["sanity"].append({"lang": lang, "query": q, "relevant": float(v[0] @ v[1]), "irrelevant": float(v[0] @ v[2]), "ordered": bool(v[0] @ v[1] > v[0] @ v[2])})
res["sanity_pass"] = sum(1 for s in res["sanity"] if s["ordered"]); res["sanity_total"] = len(SANITY)
# negation behaviour of the model itself (direct): does "not X" move a query away from X?
neg = embed(["query: films about grief", "query: films about grief but not drama", "query: films about heists", "passage: A widow in grief after a funeral. Genres: Drama.", "passage: A widow in grief after a funeral. Genres: Comedy."])
res["negation_probe"] = {"cos(q_plain, q_negated)": float(neg[0] @ neg[1]), "cos(q_plain, q_other_theme)": float(neg[0] @ neg[2]),
  "negated_query_vs_drama_passage": float(neg[1] @ neg[3]), "negated_query_vs_comedy_passage": float(neg[1] @ neg[4]), "note": "if the negated query still scores the Drama passage at least as high, vector similarity cannot enforce negation"}
json.dump(res, open(a.out, "w")); print(json.dumps({k: res[k] for k in ("padding_invariance_min_cosine", "doc_tokens", "sanity_pass", "sanity_total", "negation_probe")}, indent=1))
