# Building the Android clients

## What builds anywhere (JDK 21 + Gradle wrapper, Maven Central only)
```
cd clients/android
./gradlew test                         # unit tests, all core modules
../../clients/android/scripts/qualify-real-home.sh   # same client against a real isolated Home (needs pnpm install)
```
Versions are pinned: Gradle 8.14.3 (wrapper), Kotlin 2.0.21, OkHttp 4.12.0, kotlinx-serialization 1.7.3, kotlinx-coroutines 1.9.0.

## What needs more (Android modules, Phase 2+)
Android Gradle Plugin, Jetpack Compose, AndroidX Media3 and the Android SDK come from Google's Maven repository (`dl.google.com/dl/android/maven2`) and Google's SDK download host. Build with `-PwithAndroid` once those hosts are reachable and `ANDROID_HOME` points at an SDK (platform 35, build-tools 35.x). Release signing keys are never created or stored in the repository.

## Environment note (this campaign's cloud environment)
`dl.google.com` is refused by the environment's egress proxy (HTTP 403), so the Android SDK, AGP, Compose and Media3 cannot be downloaded here. Maven Central is reachable but intermittently answers HTTP 429; repeating the Gradle command succeeds.
