# Wave VI release artifacts

**Correction:** the cloud environment does have an Android SDK (`~/android-sdk`, platform 35) and the Android build gate (`assembleDebug` for mobile and TV, lintDebug, Android unit tests) PASSED there. Earlier notes saying the SDK was missing were wrong. Compilation and JVM/Android unit tests are not device qualification. Artifacts are built from the exact committed HEAD and never relabelled from older binaries; see the verification record in CLOUD_HANDOFF.md for the revision and checksums.

## Build (owner workstation)
```
git status --porcelain          # must be empty; the script refuses dirty trees unless ALLOW_DIRTY is set
cd clients/android && scripts/package-apks.sh dist/
```
Outputs in `dist/`: mobile and TV debug APKs, mobile and TV **unsigned** release APKs, `SHA256SUMS`, `BUILD_INFO.txt`, `BUILD_INFO.json` (revision, variants, tool versions). No credentials are embedded; the Home URL and sign-in are entered by the user in the app.

## Verify
`cd dist && sha256sum -c SHA256SUMS`, and confirm `BUILD_INFO.json` revision equals `git rev-parse HEAD`.

## Install / upgrade
- Fresh: `adb install -r helix-mobile-<v>-debug.apk` (TV: `helix-tv-...`). A TV APK on a tablet is not TV qualification.
- Upgrade: install the new APK with `-r` over the old one (same signing key required; debug builds share the local debug key). Sign-in and downloaded files are kept; copies from builds without encryption are encrypted on the next start (needs free space about the size of the copy). Do not reset the device.
- Before upgrading a real Home, take a backup (see STAGING_UPGRADE_REHEARSAL.md).

## Owner-controlled signing
See SIGNING.md. No production key exists in this repository and none was generated.
