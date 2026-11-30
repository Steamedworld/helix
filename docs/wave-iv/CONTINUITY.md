# Cross-device continuity

`PUT /api/v1/watchstate/:id` accepts optional `base_revision` (the revision the client last read) and `force`.
- Each accepted write bumps `revision` and records the writer lineage (`dev:<session id>` or `web`, never returned to clients).
- If `base_revision` is sent, differs from the current revision, and the current revision was written by a *different* lineage, the Home answers **409 `progress_conflict`** with the caller's own current state and **writes nothing**. The same lineage may always continue its own progress.
- The compare-and-swap is atomic: of several concurrent writers on one revision exactly one wins, the others get 409.
- Omitting `base_revision` keeps the old last-write-wins behaviour (web clients unchanged). `force:true` is for deliberate user actions (restart, choose "keep my place").
- Native clients read the revision when playback starts, send it with every save, and on 409 stop writing and ask: **Jump to the other device's place** or **Keep my place**. Nothing is overwritten silently.
- Progress is per household member; one member can never see or conflict with another's.

Tests: `tests/progressContinuity.test.ts` (9), Kotlin `PlaybackTest` (conflict stop, adopt, keep, revision carried). Web still uses last-write-wins (documented limitation; web adoption of revisions is Wave V).

# Source switching

- **Web** (`FailoverPrompt` + `MediaDetail`): when playback fails for good the viewer is offered verified equivalent copies on authorised Homes; choosing one opens it and **now applies the confirmed position** (previously the position in the navigation state was ignored). Qualified in real Chromium against three real Homes (`docs/wave-iv/evidence/browser-qualification.json`): a source whose file failed was offered the equivalent copy on another Home; the viewer chose it and it played. Simulated multi-Home on one machine, not a physical deployment.
- **Native**: bounded in-player recovery (2), then a `SwitchOffer` listing alternatives; the viewer chooses and playback continues from the last *confirmed* position (Kotlin tests). Native simulation only; no physical device.
