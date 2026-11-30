# Physical qualification kit (Wave III)

Everything in Wave III was proven on one development machine with synthetic media, software codecs and headless Chromium. **None of the checks below has been run.** Each is reported `NOT_RUN` until a person records evidence in `EVIDENCE_TEMPLATE.md`.

Run `./collect-facts.sh` on each machine first (read-only; installs nothing).

| ID | Check | Needs | Pass condition | Status |
|---|---|---|---|---|
| P1 | Two Homes on two real machines, real LAN | 2 hosts | Pair by invite; share one library; play 10 min; unshare; playback stops within one request | NOT_RUN |
| P2 | Home behind a real reverse proxy / TLS | proxy | Pairing and playback work over HTTPS; no mixed-content; no credentials in proxy logs | NOT_RUN |
| P3 | Real outage failover | 3 hosts | Power off the source mid-play; the prompt appears; continuing on the second copy resumes within 5 s of the stop point; nothing is switched silently | NOT_RUN |
| P4 | Credential rotation under real network loss | 2 hosts | Cut the network during rotation; both sides recover with one valid credential | NOT_RUN |
| P5 | Real browsers | Safari, Firefox, Edge, Chrome with H.264/HEVC | Playback, subtitles, keyboard control, axe scan clean | NOT_RUN (only stock headless Chromium was run) |
| P6 | Hardware encode | one GPU per vendor you use | Operator "Qualify encoders" passes; a 4K→1080p transcode holds real time; CPU stays low | NOT_RUN |
| P7 | HDR on an HDR display | HDR TV or monitor | HDR10 file direct plays with HDR on; on an SDR display the tone-mapped picture is not washed out | NOT_RUN |
| P8 | Real PGS/VobSub from retail media | sample discs you own | Subtitles burn in at the right time and position; seeking behaves | NOT_RUN |
| P9 | Dolby Vision profile 5 | DV file | Colours acceptable after tone-mapping (known weak spot) | NOT_RUN |
| P10 | Large screen / remote control | TV browser or streaming box | Every control reachable with arrow keys and Enter; text readable at 3 m | NOT_RUN |
| P11 | 24-hour soak | 1 host | No memory growth beyond 20%; no orphan ffmpeg processes; live-stream registry drains | NOT_RUN |
| P12 | Screen reader | NVDA/VoiceOver | Sign in, browse, start playback, open the subtitle menu using speech only | NOT_RUN |

Rules for whoever runs these: do not install GPU drivers for the test (use what the host already has); never paste credentials, tokens or viewer hashes into the evidence; attach the output of `collect-facts.sh` and screenshots.
