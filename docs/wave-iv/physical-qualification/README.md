# Physical qualification kit (Wave IV, native clients)

Extends the Wave III kit (P1–P12). Everything in Wave IV was built and qualified on one headless Linux machine: JVM unit tests, a real isolated Home over HTTP, real Chromium, and Android **compile/lint/assemble** only. There is no emulator, GPU or device here. Every check below is reported **NOT_RUN** until a person records evidence with `EVIDENCE_TEMPLATE.md` (Wave III) using one of the verdicts below.

Verdicts: **PASS** (observed, meets condition) · **FAIL** (observed, does not) · **BLOCKED** (cannot run: missing hardware, access, or a prerequisite failed) · **NOT_RUN** (not attempted).

| ID | Check | Needs | Pass condition | Status |
|---|---|---|---|---|
| N1 | Install + sign in on a real phone | Android 8+ phone, debug APK | HTTPS Home: connect, sign in, restart app → session restored without a password | NOT_RUN |
| N2 | Keystore-backed token storage | same phone | `adb shell run-as app.helix.mobile` shows `session.bin` has no readable `hxa_`/`hxr_`; survives app restart | NOT_RUN |
| N3 | Play/seek/resume/return on phone | phone + Home with real media | Connect→Sign in→Discover→Search→Select→Play→Seek→Resume→Return to Home completes; progress not advanced if playback never started | NOT_RUN |
| N4 | Real decoders and capability profile | 3+ different phones | Direct play where the matrix says direct; server conversion otherwise; no decoder error shown for "direct" | NOT_RUN |
| N5 | Audio focus, media notification, PiP, Bluetooth | phone | Incoming call pauses; lock-screen controls work; PiP on Home press; resumes | NOT_RUN |
| N6 | Rotation and window resize | phone/tablet | Playback and session survive rotation, split-screen, resize; no restart, no position loss | NOT_RUN |
| N7 | Tablet layouts | physical tablet (≥ 600 dp and ≥ 840 dp) | Rail at ≥ 600 dp; master-detail at ≥ 840 dp; selection survives rotation | NOT_RUN |
| N8 | TV pairing with a real remote | Android TV / Google TV + phone/web | Code shown; approve on web; TV signs in within ~5 s; decline/expiry leave TV signed out | NOT_RUN |
| N9 | D-pad navigation and focus | same TV | Every control reachable with D-pad; Back returns to the same card; no focus trap | NOT_RUN |
| N10 | TV playback quality | same TV, real media | 4K/HDR/surround per matrix; audio+subtitle menu; no dropped-frame storms; refresh-rate behaviour | NOT_RUN |
| N11 | TV performance | low-end TV box | Home scrolls without visible jank; cold start under 5 s | NOT_RUN |
| N12 | Cross-device continuity | phone + TV | Watch on phone to 10:00, open on TV: offered/resumes ≈10:00; a stale device cannot rewind (conflict dialog) | NOT_RUN |
| N13 | Revocation | any device + admin | Admin signs the device out: next request ends the session; an already-issued stream may play until its signed URL expires (≤ 4 h) | NOT_RUN |
| N14 | Cleartext policy | release APK | Release APK refuses `http://` Homes; debug APK allows only loopback/emulator | NOT_RUN |
| N15 | Install from checksummed APK | any device | `sha256sum -c SHA256SUMS` passes; installs; no bundled credentials | NOT_RUN |

Rules: never paste credentials, tokens or viewer hashes into evidence; use a throw-away Home account; do not install GPU drivers; do not expose a Home publicly for these tests.
