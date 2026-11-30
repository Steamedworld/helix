# Building and installing the Helix Android apps

Two apps: **Helix** (phone + tablet, `app.helix.mobile`) and **Helix TV** (Android TV / Google TV, `app.helix.tv`). They connect only to a Home you run; there is no Helix cloud service and no account to create.

## Build (any Linux/macOS with JDK 17 and the Android SDK, platform 35)
```
export ANDROID_HOME=$HOME/android-sdk          # sdkmanager "platforms;android-35" "build-tools;35.0.0"
cd clients/android
scripts/package-apks.sh dist                    # APKs + SHA256SUMS + BUILD_INFO.txt in dist/
```
Core (JVM) tests need only a JDK: `./gradlew test`. Real-Home qualification: `scripts/qualify-real-home.sh` (starts an isolated throw-away Home; nothing production is touched).

## Artifacts
| File | Signing | Use |
|---|---|---|
| `helix-mobile-<v>-debug.apk`, `helix-tv-<v>-debug.apk` | Android debug key (throw-away) | sideload for testing; may talk to `http://` only on emulator/loopback hosts |
| `helix-*-<v>-release-unsigned.apk` | **unsigned** | HTTPS-only, minified. You sign it with your own key (`apksigner`); this repository creates and stores no production key |

No credentials, Home addresses or tokens are baked into any APK. Verify downloads: `sha256sum -c SHA256SUMS`.

## Install
- Phone/tablet: `adb install -r helix-mobile-<v>-debug.apk`, then open Helix, enter your Home's address (https), sign in.
- TV: enable developer options → `adb connect <tv-ip>` → `adb install -r helix-tv-<v>-debug.apk`. Open Helix TV, it shows a code; on the web go to **Settings → Add a TV**, enter it, approve.

## Configure the Home
- Serve the Home over HTTPS (reverse proxy + certificate). Release apps refuse `http://`.
- Members sign in with their normal Helix username/password (phone) or approve a TV code. Admins see and sign out every device under **Settings → Signed-in devices**.
- Signing a device out ends its session at its next request; a stream URL already issued keeps working until it expires (≤ 4 h).

## Not provided
Play Store publishing, production signing, push notifications, offline downloads, Chromecast, a hosted relay.
