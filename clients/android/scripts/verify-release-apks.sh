#!/usr/bin/env bash
# Wave X-G: builds release (unsigned) and debug APKs with a qualification application-id suffix, then proves
#  1. both release APKs are free of the Cinema OS demonstration (check-release-purity.sh),
#  2. the debug APK is NOT clean (positive control: the purity check must be able to fail),
#  3. the qualification suffix gives each app an application id different from the default builds, and
#  4. release APKs are unsigned (no signing block).
# Needs ANDROID_HOME. Builds into the normal build directories; installs nothing anywhere.
set -euo pipefail
cd "$(dirname "$0")/.."
GR="${GRADLE:-./gradlew}"
$GR --no-daemon -q -PwithAndroid -PhelixQualSuffix=.xqual :app-mobile:assembleRelease :app-tv:assembleRelease :app-mobile:assembleDebug :app-tv:assembleDebug
REL_M=app-mobile/build/outputs/apk/release/app-mobile-release-unsigned.apk; REL_T=app-tv/build/outputs/apk/release/app-tv-release-unsigned.apk
DBG_M=app-mobile/build/outputs/apk/debug/app-mobile-debug.apk; DBG_T=app-tv/build/outputs/apk/debug/app-tv-debug.apk
scripts/check-release-purity.sh "$REL_M" "$REL_T" >/dev/null || { echo "FAIL: release APK contains demonstration content"; exit 1; }
if scripts/check-release-purity.sh "$DBG_M" >/dev/null 2>&1; then echo "FAIL: purity check did not flag the debug APK (positive control)"; exit 1; fi
AAPT2="$(ls -d "${ANDROID_HOME:?}"/build-tools/*/aapt2 | sort -V | tail -1)"
id() { "$AAPT2" dump badging "$1" | sed -n "s/^package: name='\([^']*\)'.*/\1/p"; }
[ "$(id "$DBG_M")" = "app.helix.mobile.xqual" ] || { echo "FAIL: mobile qualification id is $(id "$DBG_M")"; exit 1; }
[ "$(id "$DBG_T")" = "app.helix.tv.xqual" ] || { echo "FAIL: tv qualification id is $(id "$DBG_T")"; exit 1; }
[ "$(id "$REL_M")" = "app.helix.mobile" ] && [ "$(id "$REL_T")" = "app.helix.tv" ] || { echo "FAIL: release application ids changed"; exit 1; }
for a in "$REL_M" "$REL_T"; do "${ANDROID_HOME}"/build-tools/$(basename "$(dirname "$AAPT2")")/apksigner verify "$a" >/dev/null 2>&1 && { echo "FAIL: release APK is signed"; exit 1; }; done
echo "PASS: release APKs clean and unsigned; qualification ids app.helix.{mobile,tv}.xqual"
