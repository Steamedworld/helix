# Known limitations (end of Wave III)

1. **Nothing physical was tested.** All multi-Home work ran as separate servers on one machine (loopback). Real networks, proxies, TLS and outages: NOT_RUN.
2. **One real browser only:** headless stock Chromium 158 (no H.264/AAC/HEVC decoders). Safari, Firefox, Edge, real displays, screen readers: NOT_RUN.
3. **Multi-Home failover is not exercised in a browser.** Backend session qualification (13 tests) and the UI prompt after a real playback error are separate; the browser never switched copies.
4. **Automatic in-player switching is not wired.** The backend can authorise bounded automatic switching; the UI offers a choice instead.
5. **No GPU:** hardware encode and hardware tone-mapping NOT_RUN. Tone-mapping and burn-in are software only.
6. **Dolby Vision profile 5 is treated like HDR10** and may look wrong after tone-mapping.
7. **Burned-in picture subtitles** that began before a seek point are not drawn until the next cue.
8. **Native clients** cannot sign in with a bearer token (cookie sessions only).
9. **Legacy Home-wide credentials** from before Wave III keep working with their previous scope until re-paired.
10. **Metadata match/search now require an admin** (they were previously open to anonymous callers). Non-admin members see an empty candidate list.
11. **Contrast** was audited by axe on the dashboard, libraries, settings, nodes and media pages only; other pages are covered by the same design tokens but were not scanned.
12. No 24-hour soak was run.
