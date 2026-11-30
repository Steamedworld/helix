# Native client API additions (Wave IV)

Supplements `docs/wave-iii/NATIVE_API.md` (the route inventory test reads both pages). Browser cookie auth is unchanged.

## Native device sessions

A native client signs in against one Home and receives a **device session**: a short-lived bearer access token and a single-use rotating refresh token. It never receives or needs Trusted Home federation credentials, invitation tokens, relationship credentials, signed playback tokens' secrets or viewer identity hashes. Users are the existing Helix users (household members); there is no second account system.

| Item | Value |
|---|---|
| Access token | `hxa_…`, 256-bit random, 15 min, sent as `Authorization: Bearer` |
| Refresh token | `hxr_…`, 384-bit random, 30 days sliding, **single use** (rotated on every refresh) |
| Absolute session limit | 90 days from sign-in, then the user signs in again |
| At rest | SHA-256 hashes only (table `device_sessions`, migration 0027) |
| Replay | presenting an already-rotated refresh token revokes the whole device session |

Only `hxa_` bearer tokens are accepted as user credentials. Cookie session tokens and federation credentials sent as `Bearer` are ignored (401), and native tokens are rejected by federation routes.

### Routes

| Route | Auth | Notes |
|---|---|---|
| `GET /api/v1/auth/native/capabilities` | public | API version, token lifetimes, feature list. Safe to call before sign-in to validate a Home address. |
| `POST /api/v1/auth/pair/start` | public, 10/IP per 10 min | TV pairing: `{device:{name,platform}}` → `{pairingId,code:"ABCD-EFGH",pollToken,expiresInSeconds:600,pollIntervalSeconds:3}`. Code is shown on the TV; `pollToken` is a private secret that stays on the TV. |
| `POST /api/v1/auth/pair/poll` | public, throttled | `{pairingId,pollToken}` → `{state:pending|denied|expired}` or, once, `{state:approved,…device session tokens…,user}`. Unknown/consumed/wrong secret → uniform 404. |
| `POST /api/v1/auth/pair/lookup` | signed-in, 10/member per 5 min | `{code}` → `{deviceName,platform,expiresAt}` so the member sees what they are approving. |
| `POST /api/v1/auth/pair/approve` | signed-in, same throttle | `{code,decision:"approve"|"deny"}`. Approval binds the new TV session to the approving member only. |
| `POST /api/v1/auth/native/login` | public, throttled | `{username,password,device:{name,platform}}` → `{deviceSessionId,accessToken,accessExpiresAt,refreshToken,refreshExpiresAt,user}`. `platform`: `android_phone`, `android_tablet`, `android_tv`, `desktop`, `other`. 8 failures/account and 40/IP per 5 min → 429. |
| `POST /api/v1/auth/native/refresh` | public (refresh token is the credential), throttled | `{refreshToken}` → new pair. Every failure returns the same 401 body with `code: "session_ended"`; the client must sign in again. |
| `POST /api/v1/auth/native/logout` | device bearer | Revokes only the calling device. |
| `GET /api/v1/auth/devices` | session or device | Own device sessions. Admins may add `?scope=all`. Fields: `id, deviceName, platform, createdAt, lastSeenAt, expiresAt, current` (+ `userDisplayName` for admins). Never tokens or hashes. |
| `DELETE /api/v1/auth/devices/:id` | session or device | Revoke own session; admins any session. Other users' sessions answer 404 to non-admins. |

All other existing routes (`/home`, `/libraries`, `/search`, `/media/:id/playback-decision`, `/me/*`, …) accept the bearer token exactly as they accept the cookie.

### Refresh and error handling for clients
1. Refresh when `accessExpiresAt` is within ~60 s, or on a 401 from a normal request (once, then retry the request once).
2. Serialise refreshes (one in flight). A refresh response that is lost in transit leaves the device holding a token the Home has rotated: the next refresh is treated as replay and ends the session. The client then shows sign-in. This is deliberate.
3. On `session_ended`, discard stored credentials and return to sign-in.

### What revocation does
Revoking a device (logout, user, admin, password change, user disabled, refresh replay) takes effect on the next request: no new playback decisions, progress writes, refreshes or API calls. **Already-issued signed stream URLs are not bound to a device and stay valid until they expire** (`MEDIA_TOKEN_TTL_SECONDS`, default 4 h), so a stream that is mid-playback can continue until its URL expires or the player next asks for a new decision. Lower that value if immediate cut-off matters.

### Household member switching
Each member signs in separately; a device keeps one device session per member and switches locally. Sessions are isolated per user, so switching never mixes progress, watchlist or permissions.
