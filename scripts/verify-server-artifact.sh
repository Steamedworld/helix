#!/usr/bin/env bash
# Wave X-B/X-G: proves the server artifact for the committed revision (1) builds twice to the identical checksum,
# (2) installs from its own lockfile with production dependencies only, (3) boots in production mode on an empty
# synthetic data directory with throw-away secrets, answers the health endpoint, and (4) restarts on the same data.
# Loopback only; nothing is uploaded; every temporary directory is removed. Exit 0 = PASS, 2 = tree dirty / usage.
set -euo pipefail
cd "$(dirname "$0")/.."
W="$(mktemp -d)"; PID=""; cleanup() { [ -n "$PID" ] && kill "$PID" 2>/dev/null || true; rm -rf "$W"; }; trap cleanup EXIT
scripts/package-server.sh "$W/a" >/dev/null; scripts/package-server.sh "$W/b" >/dev/null
A="$(sha256sum "$W"/a/helix-server-*.tar.gz | cut -d' ' -f1)"; B="$(sha256sum "$W"/b/helix-server-*.tar.gz | cut -d' ' -f1)"
[ "$A" = "$B" ] || { echo "FAIL: artifact is not reproducible ($A vs $B)"; exit 1; }
if tar tzf "$W"/a/helix-server-*.tar.gz | grep -qE "/(bench|tests|scripts)/"; then echo "FAIL: artifact contains benchmark, test or qualification code"; exit 1; fi
mkdir "$W/x"; tar xzf "$W"/a/helix-server-*.tar.gz -C "$W/x"; cd "$W"/x/helix-server-*
pnpm install --prod --frozen-lockfile >/dev/null 2>&1 || { echo "FAIL: production install from the artifact's lockfile"; exit 1; }
cd packages/backend
PORT=$(( 20000 + RANDOM % 20000 ))
export NODE_ENV=production HOST=127.0.0.1 PORT DATA_DIR="$W/data" DB_PATH="$W/data/helix.db"
export MEDIA_TOKEN_SECRET="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
boot() { node dist/backend/src/index.js >"$W/log" 2>&1 & PID=$!; for _ in $(seq 1 40); do curl -sf "http://127.0.0.1:$PORT/api/v1/health" >/dev/null 2>&1 && return 0; sleep 0.5; done; return 1; }
boot || { echo "FAIL: first boot"; tail -5 "$W/log"; exit 1; }
# First-run protection (D-5): setup is locked without the one-time token, opens with it, and the token file is then gone.
API="http://127.0.0.1:$PORT/api/v1/auth/setup"; TF="$W/data/setup-token"
[ -f "$TF" ] && [ "$(stat -c %a "$TF")" = 600 ] || { echo "FAIL: setup token file missing or not owner-only"; exit 1; }
TOK="$(tr -d '\n' < "$TF")"; grep -q "$TOK" "$W/log" && { echo "FAIL: setup token in log"; exit 1; }
CODE="$(curl -s -o /dev/null -w '%{http_code}' -H 'content-type: application/json' -d '{"username":"owner","password":"a-good-passphrase"}' "$API")"
[ "$CODE" = 403 ] || { echo "FAIL: setup without token returned $CODE"; exit 1; }
CODE="$(curl -s -o /dev/null -w '%{http_code}' -H 'content-type: application/json' -d "{\"username\":\"owner\",\"password\":\"a-good-passphrase\",\"setupToken\":\"$TOK\"}" "$API")"
[ "$CODE" = 200 ] || { echo "FAIL: setup with token returned $CODE"; exit 1; }
[ ! -e "$TF" ] || { echo "FAIL: setup token file survived setup"; exit 1; }
kill "$PID"; wait "$PID" 2>/dev/null || true
boot || { echo "FAIL: restart on existing data"; tail -5 "$W/log"; exit 1; }
grep -qiE "$MEDIA_TOKEN_SECRET" "$W/log" && { echo "FAIL: secret in log"; exit 1; }
[ ! -e "$TF" ] || { echo "FAIL: token file recreated after setup"; exit 1; }
echo "PASS: reproducible ($A), installs, boots in production mode, locks first-run setup behind a one-time token, restarts"
