# Android TV qualification procedure (Wave X-D) — NOT_RUN, no TV hardware used

**TV status: NOT_ADMITTED.** No physical TV result may be claimed without hardware. TV administration is deferred. Google Cast is BLOCKED pending a separate product and integration decision. DLNA is deferred.

Same isolation rules as the phone matrix: qualification build `app.helix.tv.xqual`, synthetic Home, no overwrite of any existing install, device-specific authorization before installing.

| # | Area | Procedure | Pass criterion | Status |
|---|---|---|---|---|
| T1 | Pairing | Start pairing on the TV; approve on an authenticated phone/web session | Code shown on TV; approval binds one device; expired or reused codes rejected | NOT_RUN (software: devicePairing tests) |
| T2 | Authentication | Restart the TV app; wait past access-token expiry | Silent refresh; no re-pair needed | NOT_RUN |
| T3 | Focus navigation | D-pad only through home, library, details, player, settings | Every control reachable; focus always visible; back behaves; no focus traps | NOT_RUN |
| T4 | Playback | Direct, remux, transcode of generated media | Plays; seek; resume | NOT_RUN |
| T5 | Subtitles | Embedded text, bitmap, external; toggle and style | Correct rendering; burn-in path works | NOT_RUN |
| T6 | Audio | Stereo, 5.1, track switch; passthrough only if a receiver is present | Correct track; no A/V drift beyond 100 ms; passthrough behaviour recorded | NOT_RUN |
| T7 | Receiver behaviour | Connect via AVR/soundbar (HDMI ARC/eARC) if available | Format negotiation recorded; no silence/hang on track change | NOT_RUN (needs the owner's receiver) |
| T8 | Helix Connect | Phone sends playback to the TV receiver; TV receiver setting on/off | Hand-off works; disabled receiver refuses; progress follows | NOT_RUN (software: cast tests) |
| T9 | Session revocation | Administrator revokes the TV device | Playback stops at the next authorization point; app returns to pairing | NOT_RUN |
| T10 | Resilience | Home restart; network drop during playback | Recoverable state, no crash | NOT_RUN |

Evidence rules as in the phone matrix. A TV APK on a tablet is not TV qualification. Hardware and window required from the owner: a named Android TV device, an approved synthetic Home host, a test window.
