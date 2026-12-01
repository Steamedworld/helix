# Wave VI release artifacts

**Status: NOT_RUN in the cloud lane.** This environment has no Android SDK, so no APK was built here. Artifacts must be built from the exact committed HEAD on the owner's workstation (local lane) and never relabelled from older binaries.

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
- Upgrade: install the new APK with `-r` over the old one (same signing key required; debug builds share the local debug key). Sign-in and downloaded files are kept. Do not reset the device.
- Before upgrading a real Home, take a backup (see STAGING_UPGRADE_REHEARSAL.md).

## Owner-controlled signing
See SIGNING.md. No production key exists in this repository and none was generated.
