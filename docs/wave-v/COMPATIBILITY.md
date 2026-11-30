# Compatibility matrix (Wave V)

| Area | Status | Evidence |
|---|---|---|
| Android phone/tablet build (API 26+ target 35) | compiles, lint clean | CI-style build on Linux; no device run |
| Android TV (leanback) build | compiles | no device run |
| Fire OS | NOT_RUN | no Play Services dependency by design; unverified on hardware |
| Offline downloads | protocol and Kotlin core verified against a real Home | UI/background service untested on device; no WorkManager yet; only "original" quality |
| Cast to own Android TV | protocol verified (backend + real Home) | no physical TV |
| Google Cast / DLNA / AirPlay | not implemented | external-grant endpoint is the foundation |
| Browsers | Chromium verified (axe, keyboard, playback) | Firefox/Safari NOT_RUN |
