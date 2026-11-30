# Media compatibility matrix (Wave III, Phase 4)

Generated from the real decision engine by `src/services/playback/matrix.ts` (containers mp4/mkv/webm/avi/ts × video h264/hevc/vp9/av1/mpeg2/vc1 × audio aac/ac3/dts/truehd/opus, SDR and HDR variants). `tests/mediaCompatibility.test.ts` asserts the invariants below, so this page cannot drift from behaviour.

Counts of file combinations per outcome:

| Client | Server | direct_play | remux | audio_transcode | transcode | unsupported | HDR→SDR |
|---|---|---|---|---|---|---|---|
| Typical browser | Full server | 8 | 12 | 30 | 175 | 0 | 75 |
| Typical browser | No ffmpeg | 12 | 0 | 0 | 0 | 213 | 0 |
| Browser with HEVC (Safari-class) | Full server | 4 | 16 | 30 | 175 | 0 | 75 |
| Browser with HEVC (Safari-class) | No ffmpeg | 6 | 0 | 0 | 0 | 219 | 0 |
| HDR-capable large screen | Full server | 42 | 63 | 70 | 50 | 0 | 0 |
| HDR-capable large screen | No ffmpeg | 42 | 0 | 0 | 0 | 183 | 0 |

## Invariants (tested)
- Direct play only when container, video codec and audio codec are all natively supported by the client, and no HDR conversion is due.
- With a working ffmpeg nothing playable is refused.
- Without ffmpeg only genuinely compatible files play; everything else says so plainly.
- HDR10 / HLG / Dolby Vision to an SDR client is tone-mapped to BT.709 (a transcode). HDR-capable clients (`hdr: true`: HDR display and an HDR-capable codec) are never converted.
- If ffmpeg lacks `zscale`/`tonemap`, conversion still happens, flagged `hdr_tonemap_unavailable` (colours may look washed out). If the server cannot transcode at all, HDR plays unconverted (`hdr_not_converted`) rather than failing.

## Subtitles
| Kind | Delivery |
|---|---|
| SRT, ASS/SSA, WebVTT, mov_text, sidecar files | Separate WebVTT track (never burned) |
| PGS, VobSub (DVD), DVB bitmap | Burned into the video (forces a transcode) when chosen and the server can convert; otherwise a clear notice |
| Subtitles off | Nothing burned; original quality untouched |

## Verified on real ffmpeg (software encoder, synthetic clips)
10-bit PQ clip probed as `hdr10` with bit depth 10; tone-mapped output is 8-bit yuv420p BT.709 and non-empty; a handcrafted PGS stream burned in produces different output from the same conversion without it.

## Not verified
Real-world Dolby Vision profile 5 (needs a DV-aware tone-mapper; treated like HDR10 and may look off), hardware tone-mapping, real PGS from retail discs, and seeking inside burned-in subtitles that began before the seek point.
