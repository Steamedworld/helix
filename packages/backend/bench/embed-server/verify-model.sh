#!/usr/bin/env bash
# Prints what you need to verify an embedding model directory by hand. Reads only; downloads nothing.
set -euo pipefail
dir="${1:?usage: verify-model.sh <model-dir>}"
[ -d "$dir" ] || { echo "not a directory: $dir" >&2; exit 2; }
echo "== files and SHA-256 =="
( cd "$dir" && find . -type f \( -name '*.onnx' -o -name 'tokenizer.json' -o -name 'config.json' -o -name 'README.md' -o -name 'LICENSE*' \) -print0 | sort -z | xargs -0 sha256sum )
echo
echo "== dimension (hidden_size) and model type from config.json =="
python3 - "$dir/config.json" <<'PY'
import json, sys
c = json.load(open(sys.argv[1]))
print({k: c.get(k) for k in ("model_type", "hidden_size", "max_position_embeddings", "vocab_size")})
PY
echo
echo "== licence line in the model card (compare with the model page) =="
grep -iE '^license:' "$dir/README.md" 2>/dev/null || echo "no README.md with a license: line found; check the model page"
