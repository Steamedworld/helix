# Physical-device and operational test plan (PROPOSAL; none of this has been run)

Evidence types are kept apart throughout: **Robolectric** (JVM simulation, run in Wave IX-Q), **emulator** (not run), **physical device**
(not run). Nothing below may be reported as passed until a person has run it on the device and the result is recorded.

## Device and safety rules
- Primary: the existing Fire tablet (KFRASWI) already running the qualified installation. Do NOT overwrite that installation; install the
  Wave IX build only after the owner gives device-specific authorization, preferably as a separate build/package where the platform permits,
  otherwise only with the owner's explicit OK to update.
- Do not touch Orbified, do not clear app data or system logs, do not sign out the owner's real account. Use synthetic accounts and
  synthetic media on a synthetic Home. TV administration is deferred (not in scope).
- APK provenance: debug APKs from the cloud lane are unsigned-for-distribution test builds (see the Wave IX-Q report for checksums);
  they are not distributed. The workstation APK from the earlier approved build is a different binary.

## Priority order
1. Existing Fire KFRASWI configuration still starts, signs in, plays (regression).
2. Administrator summary: You > Home health shows the read-only summary; wording matches the web; "open Helix Control on the web" note present.
3. Ordinary-member denial: a member account has no Home health row and cannot reach findings by any route.
4. Household switching between members, then sign-out: administrator view disappears for the member.
5. Picture-in-picture while playing, then return.
6. Tablet landscape: summary and playback layout.
7. Existing playback and offline regressions: download, play offline, resume, progress sync, federation, Media3 playback.
8. Home unreachable: airplane mode on the tablet shows "couldn't read", never "all clear".

## Recording
For each item: device, build checksum, date, tester, pass/fail, a photo or screen capture. Failures are kept as evidence.

## Operational items still owner-only
Real library behaviour, real attached-drive backup (see SEAGATE_TEST_PLAN.md), peers/federation across real machines, the 24-hour soak
(HOLD), FFmpeg contention benchmark (needs a quiet machine), governor activation decision on a real Home.
