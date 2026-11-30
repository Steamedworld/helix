#!/usr/bin/env bash
# Builds the Helix Android clients and writes APKs + SHA256SUMS + BUILD_INFO to ${1:-dist/}.
# Debug APKs are signed with Android's throw-away debug key. Release APKs are produced UNSIGNED: this repository
# never creates, stores or bundles a production signing key, and no credentials are baked into either build.
# Requires ANDROID_HOME (Android SDK) and network access to Maven Central/Google Maven on first run.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:-dist}"; mkdir -p "$OUT"; rm -f "$OUT"/*.apk "$OUT"/SHA256SUMS "$OUT"/BUILD_INFO.txt
GR="${GRADLE:-./gradlew}"
$GR --no-daemon -q -PwithAndroid :app-mobile:assembleDebug :app-tv:assembleDebug :app-mobile:assembleRelease :app-tv:assembleRelease
V="$(cat VERSION)"
cp app-mobile/build/outputs/apk/debug/app-mobile-debug.apk "$OUT/helix-mobile-$V-debug.apk"
cp app-tv/build/outputs/apk/debug/app-tv-debug.apk "$OUT/helix-tv-$V-debug.apk"
cp app-mobile/build/outputs/apk/release/app-mobile-release-unsigned.apk "$OUT/helix-mobile-$V-release-unsigned.apk"
cp app-tv/build/outputs/apk/release/app-tv-release-unsigned.apk "$OUT/helix-tv-$V-release-unsigned.apk"
( cd "$OUT" && sha256sum *.apk > SHA256SUMS )
REV="$(git rev-parse HEAD 2>/dev/null || echo unknown)"
if [ "$REV" != unknown ] && [ -n "$(git status --porcelain --untracked-files=no -- . ../../docs 2>/dev/null)" ]; then DIRTY=true; else DIRTY=false; fi
if [ "$DIRTY" = true ] && [ "${ALLOW_DIRTY:-0}" != 1 ]; then echo "refusing to label artifacts: working tree is dirty (commit first, or ALLOW_DIRTY=1 for a dev-only build marked dirty)" >&2; exit 2; fi
TS="$(date -u +%FT%TZ)"
TOOL="gradle=$($GR --version 2>/dev/null | awk '/^Gradle /{print $2}') jdk=$(java -version 2>&1 | awk -F\" '/version/{print $2; exit}') ndk=none android-platform=35"
{
  echo "helix-android $V"; echo "revision: $REV"; echo "dirty: $DIRTY"; echo "built: $TS"; echo "toolchain: $TOOL"
  echo "variants: debug (Android debug key), release (UNSIGNED; no production key exists in this repo)"
} > "$OUT/BUILD_INFO.txt"
{
  printf '{\n  "version": "%s",\n  "revision": "%s",\n  "dirty": %s,\n  "built": "%s",\n  "toolchain": "%s",\n  "artifacts": [\n' "$V" "$REV" "$DIRTY" "$TS" "$TOOL"
  first=1; for f in "$OUT"/*.apk; do b=$(basename "$f"); h=$(sha256sum "$f" | cut -d' ' -f1)
    case "$b" in *debug*) var=debug;; *) var=release-unsigned;; esac
    [ $first = 1 ] || printf ',\n'; first=0
    printf '    {"file": "%s", "variant": "%s", "sha256": "%s"}' "$b" "$var" "$h"; done
  printf '\n  ]\n}\n'
} > "$OUT/BUILD_INFO.json"
cat "$OUT/SHA256SUMS"
