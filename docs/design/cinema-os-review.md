# Cinema OS: how to review (no backend needed)

Everything here runs on demonstration data and simulated playback. Nothing talks to a Helix Home.

## Desktop
- Static build: unpack `helix-cinema-web-review-build.tgz`, serve the folder (`python3 -m http.server`) and open `/page.html`, or open the Artifact link.
- From source: `pnpm install`, then `cd packages/frontend && VITE_CINEMA_DEMO=1 npx vite --port 5199` and open http://localhost:5199/cinema
- Rebuild the static bundle: `VITE_CINEMA_DEMO=1 VITE_CINEMA_REVIEW=1 npx vite build --base ./ --outDir <dir>`

## Android (debug only, separate identity)
- Phone and tablet: package `app.helix.mobile.cinema`, label "Helix Cinema OS (demo)".
- Television: package `app.helix.tv.cinema`, same label.
- They install beside the qualified Helix apps (`app.helix.mobile`, `app.helix.tv`) and never replace them. Install with `adb install -r` (no uninstall, no `pm clear`, no log clearing).
- Build: `cd clients/android && ANDROID_HOME=<sdk> ./gradlew :app-mobile:assembleDebug :app-tv:assembleDebug -PwithAndroid`
- Screenshots: `./gradlew :cinema-demo:testDebugUnitTest -PwithAndroid -ProbolectricDir=<dir>` (Robolectric JVM renders, not a device).
