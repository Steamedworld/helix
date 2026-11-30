# Native client architecture (Wave IV)

## Principles
- The Helix backend stays authoritative. There is no Android-specific backend; native clients use the same `/api/v1` routes as the browser.
- One shared foundation, several presentation surfaces: phone, tablet and television share networking, auth, model, design tokens and (from Phase 2) playback; only the presentation layer differs.
- No WebView wrapper. The UI is native Compose; playback is AndroidX Media3.

## Module inventory (`clients/android/`)

| Module | Kind | Status | Purpose |
|---|---|---|---|
| `core-model` | Kotlin/JVM | built, tested | Serializable API types, the shared `HelixJson`. |
| `core-network` | Kotlin/JVM | built, tested | `HomeAddress` (https-only parsing, scoped dev exceptions), `HelixHttp` (timeouts, bounded retry, cancellation, no redirects, single bearer source), structured `ApiException`s, capability negotiation hook. |
| `core-auth` | Kotlin/JVM | built, tested, real-Home qualified | `SessionManager` (sign-in, single-flight refresh with rotation, logout, member switching), `TokenStore`, `EncryptedFileTokenStore`, `SecretCipher`. |
| `core-design` | Kotlin/JVM | built, tested | Design tokens (colour, spacing, type scales per form factor, a11y minimums, motion). |
| `core-playback`, `feature-*`, `mobile`, `tablet`, `television` | Android | Phase 2–4 | Need AGP, Compose, Media3 and an Android SDK; see `ANDROID_BUILD.md`. |

Core modules are plain Kotlin/JVM on purpose: everything security-relevant (addresses, tokens, refresh, storage format, error mapping) is unit-tested on any machine and against a real Home, with no emulator. Android-only pieces (Keystore-backed `SecretCipher`, Compose UI, Media3) are thin adapters over these.

## Credential separation
| Credential | Held by | Used for | Reaches native client? |
|---|---|---|---|
| Native access token `hxa_` (15 min) | device | `Authorization: Bearer` to its own Home | yes |
| Native refresh token `hxr_` (single use) | device (Keystore-encrypted) | `POST /auth/native/refresh` | yes |
| Cookie session (`helix_session`) | browsers | web UI | no |
| Federation / relationship credentials | Home ⇄ Home | peer APIs | **never** |
| Invitation tokens | admin → peer Home | pairing | **never** |
| Signed stream/artwork tokens | issued per playback | media URLs | yes (opaque URLs) |
| Viewer identity hashes | Home ⇄ Home | per-user remote progress | **never** |
| Password | user, at sign-in only | exchanged once for a device session | typed, never stored |

Server enforcement: only `hxa_` bearer values authenticate users; cookie tokens or federation credentials presented as `Bearer` are ignored; native tokens are rejected by federation routes (tests in `nativeAuth.test.ts`).

## Decisions
1. **Device sessions, not long-lived tokens.** 15-minute access + 30-day single-use refresh, 90-day absolute cap. Replay of a rotated refresh token revokes the whole session (theft detection). Cost: a refresh response lost in transit ends the session; the client signs in again (documented, tested).
2. **Hashes only at rest** (SHA-256 of 256/384-bit random values: no salt/KDF needed for high-entropy secrets).
3. **No new account system.** Device sessions hang off existing `users` rows; household switching is local (one session per member).
4. **Throttling is in-process** (8 failures per account / 40 per IP per 5 min on sign-in; 120 per IP on refresh). Consequence: an attacker can lock one account out of *native* sign-in for 5 minutes; browser sign-in and existing sessions are unaffected.
5. **Cleartext only by explicit exception**: `DevelopmentExceptions(cleartextHosts)` is empty in production code paths and is used only by qualification tests against `127.0.0.1`.
