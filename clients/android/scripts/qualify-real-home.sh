#!/usr/bin/env bash
# Runs the Kotlin client core against a REAL, isolated Helix Home (random throw-away credentials, temp DB).
# Usage: clients/android/scripts/qualify-real-home.sh        (needs: pnpm install done, gradle or ./gradlew, JDK 21)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
OUT="$(mktemp)"; trap 'kill -- "-${HOME_PID:-0}" 2>/dev/null; pkill -f "qualification-home.ts $OUT" 2>/dev/null; true; rm -f "$OUT"' EXIT
GRADLE="${GRADLE:-$(command -v gradle || true)}"
[ -x "$ROOT/clients/android/gradlew" ] && GRADLE="$ROOT/clients/android/gradlew"
[ -n "$GRADLE" ] || { echo "NOT_RUN: gradle not found"; exit 3; }
cd "$ROOT/packages/backend"
( setsid pnpm exec tsx scripts/qualification-home.ts "$OUT" < /dev/null > "$OUT" 2>/dev/null & echo $! > "$OUT.pid" ) ; HOME_PID="$(cat "$OUT.pid")"; rm -f "$OUT.pid"
for _ in $(seq 1 60); do grep -q '^{' "$OUT" && break; sleep 1; done
J="$(grep '^{' "$OUT" | head -1)"; [ -n "$J" ] || { echo "FAIL: qualification Home did not start"; exit 1; }
field() { node -e "process.stdout.write(String(JSON.parse(process.argv[1])[process.argv[2]]))" "$J" "$1"; }
export HELIX_QUALIFY_URL="$(field url)" HELIX_QUALIFY_ADMIN="$(field admin)" HELIX_QUALIFY_USER="$(field user)" HELIX_QUALIFY_PASSWORD="$(field password)"
cd "$ROOT/clients/android"
"$GRADLE" --no-daemon -q qualifyRealHome
echo "PASS: real-Home native client qualification"
