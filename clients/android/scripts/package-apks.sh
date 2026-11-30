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
{ echo "helix-android $V"; echo "revision: $(git rev-parse --short HEAD 2>/dev/null || echo unknown)"; echo "built: $(date -u +%FT%TZ)"; echo "signing: debug = Android debug key; release = UNSIGNED (no production key exists in this repo)"; } > "$OUT/BUILD_INFO.txt"
cat "$OUT/SHA256SUMS"
