# Helix Connect (Wave VI, Phase 3)

Verdicts use PASS / FAIL / BLOCKED / NOT_RUN. Protocol and model tests are not hardware qualification.

## Receiver discovery
`GET /api/v1/cast/receivers?details=1` (native device sessions only) returns the signed-in member's own opted-in TVs with `kind`, `deviceType`, `available`, `confirmation` (`on_screen` by default, `automatic` only if the TV opted in), `capabilities` and `activePlayback`. `?includeUnavailable=1` also lists opted-in TVs not seen in the last 20 s as `available:false`. The plain call is unchanged. No tokens, hashes or other members' devices are returned. Pairing grants nothing; a TV must opt in as a receiver.

## Adapters (`GET /api/v1/cast/adapters`)
| Kind | State | Verdict |
|---|---|---|
| `helix_tv` | available | Backend protocol PASS; physical TV NOT_RUN (local lane) |
| `google_cast` | `not_configured` | **BLOCKED**: needs a Google Cast Application ID registered by the Home owner. Set `HELIX_CAST_APP_ID` (8 hex chars). Helix invents and registers nothing. Even when set, the Cast sender is not in this build (`cast_sender_not_implemented`); no Chromecast tested. |
| `dlna` | `deferred` | Deferred: renderer addresses come from unauthenticated discovery (SSRF), renderers fetch plain HTTP with bearer-like URLs, no safe allowlist model. No insecure compatibility mode. |

Google services stay optional; core playback and Helix TV handoff never use them.

## External grants
`POST /cast/external-grant` with `receiverKind` is refused (409 `receiver_not_configured`) for `helix_tv`, unknown kinds, unconfigured `google_cast` and `dlna`. Without `receiverKind` behaviour is unchanged (10-minute, file-scoped URL).

## Interruption recovery
Existing: receiver revoked or opted out leaves the controller able to `return` with the last confirmed position (tested in Wave V). Confirmation-by-default, same-member only and 2-minute pickup are unchanged.

## Kotlin
`core-cast` `Receiver` gains defaulted fields (older Homes still decode); `AdapterStatus`, `CastController.pickerReceivers()` and `adapters()` added. Tests: model decoding (PASS). TV/phone UI wiring and real-device handoff: NOT_RUN.
