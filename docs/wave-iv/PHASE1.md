# Wave IV Phase 1: native client foundation

## Delivered
- Backend: device sessions (migration 0027), bearer authentication, refresh rotation with replay revocation, logout, per-device and admin revocation, password-change and disable revocation, throttling, capabilities endpoint, safe device listing (`/api/v1/auth/devices`).
- Web: Settings → "Signed-in devices" (own devices; admins see all), with confirmation before sign-out.
- Kotlin core (JVM): `core-model`, `core-network`, `core-auth`, `core-design`.
- Reproducible browser qualification: `playwright@1.63.0` is now an exact devDependency of `@helix/backend`; `pnpm install` is enough (browser binaries come from `PLAYWRIGHT_BROWSERS_PATH` or `pnpm exec playwright install chromium`). The gate still reports NOT_RUN, never PASS, when Chromium is missing.
- Gates added: `native_auth`, `native_client_core_tests`, `native_client_real_home` (NOT_RUN when Gradle/JDK are absent).

## Qualification (what was actually run)
| Check | Result |
|---|---|
| Backend adversarial native-auth tests | 30 passed |
| Kotlin unit tests (network 20, auth 17, design 5) | passed |
| Kotlin client ⇄ real isolated Home (sign-in, refresh rotation, replay rejection, logout, admin revocation, household isolation, encrypted storage restore) | 3 of 3 passed |
| Real headless Chromium qualification with repo-pinned Playwright | PASS |
| Android Keystore-backed storage | NOT_RUN: no Android SDK/emulator; `SecretCipher` interface and AES-GCM format are tested on the JVM, the Keystore adapter lands with the Android modules |

## Defects found and repaired
- Kotlin `HelixHttp`: response bodies were read outside the cancellable call, so cancelling a coroutine did not abort a slow body. Fixed by reading the body inside the call; regression test added.
- Test-harness trap: JUnit silently skips `@Test` methods that return a value; found by comparing declared vs executed counts, fixed.

## Limitations
- Already-issued signed stream URLs survive device revocation until they expire (default 4 h).
- Throttling is in-memory and per process (resets on restart).
- A refresh response lost in transit ends the session (strict replay rule).
