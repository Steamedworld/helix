# Wave II — Phase 2: Intelligent playback engine

## What existed

Local and Trusted Home playback were direct-only: a signed byte-range URL in a bare `<video controls>`. No stream analysis, no audio/subtitle selection, no conversion, no quality control. `media_versions` held a container/codec guess from the filename.

## What was implemented

### Media analysis
- Migration `0020_playback_engine` (additive, no data rewritten): `media_streams` (one row per video/audio/subtitle stream, plus sidecar subtitles), `media_files.probed_at / probe_status / bit_rate`, `user_preferences`.
- `services/playback/probe.ts`: ffprobe (execFile, no shell, timeout) → normalised streams; attached cover art ignored; sidecar discovery (`Movie.en.srt`, `Movie.eng.forced.srt`, `.sdh`, `.vtt`) restricted to the media file's own directory. Version codecs/resolution/duration are updated from real data. Probing runs after scans (opt-out `HELIX_PROBE_ON_SCAN=false`) and lazily on first playback. Failures are recorded, never thrown.

### Decision engine (`services/playback/decision.ts`, pure)
For (media, browser profile, server capabilities, viewer request) it returns exactly one strategy with machine reasons and a plain-language explanation:

| Strategy | When |
|---|---|
| `direct_play` | container, video and audio all decodable by this browser and no downscale requested |
| `remux` | codecs decodable but container is not (e.g. H.264/AAC in MKV) → fragmented MP4, stream copy |
| `audio_transcode` | video decodable, chosen audio track is not (e.g. AC-3) → video copy, AAC stereo |
| `transcode` | video not decodable (e.g. HEVC on most browsers) or a lower quality was chosen → H.264/AAC |
| `unsupported` | conversion needed but unavailable (no ffmpeg / encoder) — explained calmly |

The browser profile comes from `canPlayType`/`MediaSource.isTypeSupported` (`clientCapabilities.ts`); unknown browsers get a conservative H.264/AAC/MP4 profile. Unprobed media in a browser-native container is direct-played (`codec_unknown_assumed_compatible`) so behaviour never regresses.

### Conversion streams
`GET /api/v1/media-files/:id/transcode` — signed token or session, `can_play` re-checked per request, strict parameter validation, bounded concurrency (`HELIX_MAX_TRANSCODES`, 503 + Retry-After), ffmpeg killed on client disconnect and on server close. Output is fragmented MP4 to stdout; the filesystem path is never sent to the client. Copy modes start at a keyframe at/before the requested position (reported back as `startSeconds`) so the player's timeline stays exact.

### Audio and subtitles
- Audio track list with language, codec and channel labels; preference (`audioLanguage`) chooses the default, falling back to the file default.
- Subtitles: embedded text tracks (SubRip/ASS/WebVTT/mov_text) are converted to WebVTT via ffmpeg (LRU cache); sidecar `.srt`/`.vtt` are read only by bare filename after a realpath check that the file lives directly in the media directory (traversal and symlinks refused). Image subtitles (PGS/VobSub) are listed but marked not deliverable (415, `subtitle_format_unsupported`) — burn-in is not implemented. `?offset=` shifts cues for conversion streams that start mid-file.
- Modes `off | auto | always | forced_only`; `auto` selects forced tracks in the preferred language.

### Hardware-acceleration readiness
`GET /api/v1/admin/playback/capabilities` reports for VA-API / QSV / NVENC / AMF: compiled into ffmpeg, device present, qualification. `POST …/qualify` runs a 1-second synthetic encode (lavfi test source, never library media) per available encoder. A hardware encoder is used only after its test encode passes in this process, or when the operator sets `HELIX_HWACCEL`. Helix never installs or modifies drivers. Settings shows this panel to admins.

### Player experience (`HelixPlayer`, `LocalEnginePlayer`)
Custom accessible controls (seek, ±10 s, volume, CC/Audio/Quality/Info menus, fullscreen, keyboard: space/k, ←/→, j/l, ↑/↓, m, f, c, Esc), buffering and reconnecting states, calm error with "Try again" (up to two automatic recoveries at the last position), resume choice ("Resume from X" / "Start from the beginning"), absolute timeline across conversion restarts, token refresh for direct play. Choices persist to `/api/v1/me/preferences`.

## Defects found and repaired
1. **Playback-session IDOR.** `PATCH /playback-sessions/:id` updated any user's session; `POST` did not check `can_play` or that the version/file belonged to the item. Both fixed.
2. **Resume never loaded.** `MediaDetail` never fetched the viewer's saved watch state, so playback always started at 0 and the first periodic save overwrote real progress. Now loaded before the player mounts (`GET /watchstate/:media_item_id`).
3. **Remote-resume wrote progress on click.** The "use remote position" action upserted watch state before any playback; it now only seeds the player's start position. Progress is written only after real playback.
4. Progress is now gated in the player itself: nothing is reported before playback is actually running at the intended position, across source swaps, or after a failed start.

## Tests
- Backend `tests/playbackEngine.test.ts` — 37 tests against synthetic media generated with ffmpeg (MP4 H.264/AAC; MKV H.264 + AC-3 eng + AAC fra + forced eng SRT; HEVC MKV): decision matrix, probing, sidecars, range requests, remux/audio-transcode/transcode outputs verified by ffprobe, keyframe-aligned start offset, 480p downscale, parameter validation, `can_play` revocation mid-session, subtitle conversion/offset, traversal and symlink refusal, image-subtitle 415, preferences validation and isolation, session ownership, capability report and qualification, concurrency limit.
- Frontend: `HelixPlayer.test.tsx` (12: gating, completion, failed start, recovery, resume, start over, restart-mode seek, keyboard, menus), `clientCapabilities.test.ts` (3), `PlaybackCapabilitiesPanel.test.tsx` (2).

## Qualification status
| Item | Status |
|---|---|
| Software remux / audio conversion / H.264 conversion on this host (ffmpeg 6.1.1) | PASSED (automated, synthetic media) |
| GPU acceleration (VA-API, QSV, NVENC, AMF) | **NOT_RUN** — encoders compiled in, but no GPU device exists on the qualification host |
| Real browsers (Safari/iOS, Firefox, Chrome, Edge, TVs) | **NOT_RUN** — only jsdom; decisions depend on each browser's `canPlayType` |
| Native clients | **NOT_RUN** — none exist |

## Limitations
- Seeking in conversion modes restarts the stream at the new position (keyframe-granular for copy modes); there is no HLS segmenting.
- Trusted Home (remote) playback is unchanged: direct stream through proxy, browser-native formats only.
- Encoder qualification results live in memory and reset on restart.
- Image subtitles cannot be shown (no burn-in). ASS styling is flattened to WebVTT.
- Conversion is CPU-bound; `HELIX_MAX_TRANSCODES` should be sized for the host.

## Migration notes
`0020_playback_engine` only adds tables and nullable columns. Existing files are analysed on the next scan or first playback. Rolling back the code leaves the new tables unused and harmless.
