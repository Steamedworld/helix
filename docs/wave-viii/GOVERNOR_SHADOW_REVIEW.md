# Governor shadow review and policy recommendation

Status: evidence review and a recommendation for separate owner approval. **The default governor is unchanged and pressure-aware indexing is not active.**

## Evidence reviewed

One shadow record, 2026-12-07 18:35Z to 19:34Z, on the EliteDesk workstation (profile `low`, 30 s interval, read-only). The sampler started no work. Full aggregate output: `evidence/governor-shadow/analyze-output.compact.json` (whitespace compacted; the saved original is on the workstation, SHA-256 46e0df34…2e17, from input shadow.jsonl SHA-256 4ebebb73…7904 and `bench/governor/analyze.mjs` at fbc904a3). The sampler's final summary write did not happen, so `ended` is null; every observation through 19:34:33Z is present.

The existing evidence is enough to form a recommendation, so no further monitoring was run. It is not enough to justify activating anything that allows more work than today (see limits).

## Results

| Measure | Value |
| --- | --- |
| Total observed time | 59.5 minutes, 119 observations, median gap 30.0 s (max 37.7 s) |
| Metric availability | 119 of 119 for every signal (load, CPU use, CPU/memory/IO pressure, free memory, swap rates, conversions) |
| Baseline policy would have indexed | 48 observations (40%); it held 71 times, every time on load |
| Proposed policy would have indexed | 25 observations (21%, about 12.5 minutes); runs of 1, 4, 4, 5, 5, 5 and 1 observations |
| Agreement | 92 of 119 |
| **Additional eligible opportunities** (baseline held, proposal would index) | **2** (1.7%), consecutive, at 19:04Z |
| Proposal stricter than baseline | 25 (baseline would have indexed, proposal held) |
| Proposal holds by reason | IO pressure 51, hysteresis 23, CPU busy 10, CPU pressure 9, memory pressure 1 |

The two extra opportunities: load per core 0.65 with CPU use 14 to 20%, CPU pressure 0.5 to 2.9, IO pressure 0, 17 GB free, no swap activity. Both look like real spare capacity, but two consecutive samples are not a basis for relaxing a safety ceiling.

## Resource conditions in the hour

- Load 1-minute: median 2.5, 90th percentile 9.8, max 14.8 on 4 cores (load per core median 0.63, 90th percentile 2.45).
- CPU use: median 19%, 90th percentile 75%, max 93%.
- IO pressure (stalled share): median 2.9, 90th percentile 77.6, max 94.9. The host was either quiet or badly I/O-stalled; there was little in between.
- Memory: free memory never below 8.7 GB; memory pressure max 1.5; swap-in max 12 pages/s, swap-out max 113 pages/s (both far under the 256 limit), although the swap area was full.
- Conversions and playback: **none observed** (conversion count 0 in all 119 observations).

## False eligibility risks

1. **CPU "full" pressure is not a spare-capacity signal.** It read 0 in all 119 observations, including all 21 observations where the CPU was more than half busy. The proposal never treats it as a permit; that stays so.
2. **Load alone misreads I/O stalls.** In 48 observations load was above 1 while the CPU was under 20% busy. The baseline held on load in those cases, but it would also have indexed during I/O stalls when load happened to be low (25 times the proposal held for I/O or CPU pressure where the baseline would have indexed). That is the real value of the proposal: it is a stricter, better-informed hold.
3. **Permission flips.** Of 24 permissive observations that had a following sample, 6 (25%) were followed by a veto at the next sample. Conditions on this host change within half a minute.
4. **Unexercised protections.** No playback or conversion was active, so the evidence says nothing about how the proposal behaves under them. Those protections are unchanged hard rules in the proposal (they are evaluated first, before any pressure signal) and are covered by the 12 unit tests, but they were not exercised on real load.
5. **Detection limits of the sampler.** It counts only processes named `ffmpeg`, every 30 s; a short transcode or direct-play streaming would not show. One memory-pressure veto occurred whose triggering signal is not visible in the aggregate output.
6. **One host, one hour.** The load pattern (unrelated development jobs) is not a typical media-server day.

## Playback, conversion, memory and I/O protections

Unchanged and first in the order of evaluation: pause while a conversion is active, the available-memory floor, the indexing window. The proposal can only add vetoes after those; it cannot override them. Memory and swap rates stay vetoes. I/O pressure is new and was the dominant hold (51 of 119).

## Recommendation (for separate owner approval; nothing is activated by this document)

1. **Adopt the pressure signals as a veto-only layer, default off.** An administrator setting, off by default: when on, indexing is allowed only if the existing baseline allows it AND the pressure layer has no veto. It can only hold more work, never allow more. On this record it would have held the 25 observations where the baseline would have indexed during CPU or I/O pressure, and added none.
2. **Do not enable the "opportunity" side** (allowing work the baseline holds). Two samples are not evidence. Revisit only after a longer record that includes active playback and at least one conversion, and only with a fresh approval.
3. **Thresholds: keep the shadow values.** CPU use 0.60; CPU pressure (some) 10 over 10 s and 15 over 60 s; memory pressure (some) 5 and (full) 1; I/O pressure (full) 10; swap-in and swap-out 256 pages/s; hard load ceiling 2.0 per core. Reason: I/O pressure is bimodal here (median 2.9, 90th percentile 77.6), so anything between about 10 and 70 gives the same decisions; CPU and memory values already sit comfortably between idle and busy readings.
4. **Hysteresis.** Deny immediately. Release a veto only after 4 consecutive permissive observations at 30 s (about 2 minutes), up from 3. Basis: 25% of the permissive observations at 3 were reversed by the next sample. This is a judgment from one record, flagged as such.
5. **Conservative fallback.** If CPU use or CPU pressure cannot be read (non-Linux, a container without pressure files), use the baseline unchanged; never treat a missing signal as permission. If a single optional signal (memory, I/O, swap) is missing, treat it as "no veto from that signal" only when the others are present; record which signals were missing for the administrator.
6. **Never use CPU "full" pressure equal to 0 as proof of spare capacity.**
7. **Visibility.** Show the administrator the last decision and its reason in plain words in Helix Control (this fits the Wave IX health work), including "held because the disk was busy".
8. **Before activation:** owner approval; unit tests plus the 40 gates; a rollback that is just switching the setting off. A shadow hour with real playback is advisable but not required for a veto-only layer because it cannot allow more.

## Limits of this review

Single host, single hour, no playback or conversion observed, two opportunity samples. The numbers support "stricter holds are well founded"; they do not support "more indexing is safe".
