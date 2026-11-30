# Wave IV known limitations

1. **No emulator or device was available** (no /dev/kvm). Compose screens, Keystore encryption, Media3 decoding, PiP, audio focus, rotation and every TV remote interaction are compile-verified and unit/JVM-tested only. See `physical-qualification/` (N1–N15, all NOT_RUN).
2. **Robolectric Compose focus tests** exist (`app-tv/src/focusTest`, `-PwithFocusTests`) but could not be run: one Maven artifact (`robolectric nativeruntime-dist-compat`) was rate-limited by the environment's proxy. Pure remote-key mapping tests ran and pass. D-pad "no focus trap" is therefore **NOT_RUN** beyond design.
3. Revoking a device session does not cut an already-issued signed stream URL (≤ 4 h TTL).
4. Web clients still save progress last-write-wins; revision checks are native-only (opt-in per request).
5. Release APKs are unsigned by design; debug APKs use the debug key.
6. Native seek for converted streams restarts the stream (Home-side limitation).
7. The Home treats empty client capability lists as its conservative default rather than "nothing".
8. Pairing codes are throttled per IP and per member in memory (reset on Home restart, single-process Home).
9. A non-zero confirmed position carried through a *browser* source switch was not reproducible in the real-browser scenario (the failing copy never started); it is covered at backend, Kotlin and unit level.
10. Multi-Home qualification is simulated on one machine, not a physical deployment.
