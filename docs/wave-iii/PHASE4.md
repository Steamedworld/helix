# Phase 4: advanced media compatibility and transcoding

New: migration `0026_media_hdr` (additive: `media_streams.hdr_format`, `bit_depth`); HDR probing; tone-mapping decision and ffmpeg chain; bitmap subtitle burn-in (filter graph); per-viewer transcode cap and load diagnostics; capability report additions; `matrix.ts`; client HDR detection; subtitle menu shows burn-in tracks; release gate `media_compatibility`.
Changed behaviour: PGS/VobSub previously produced a "not supported" notice; they now burn in when the server can convert (the older test was updated to cover the no-transcode case, and new tests cover burn-in).
Tests: 20 new backend (3 on real ffmpeg), 2 new frontend.
Docs: MEDIA_MATRIX.md, TRANSCODE.md. GPU and hardware tone-mapping NOT_RUN.
