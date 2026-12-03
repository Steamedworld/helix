# Round 1 — revision 2e3f0e7a (historical, 2026-12-02)

**The original round-1 capture files no longer exist.** They were kept in a session scratch folder under `/tmp` on the workstation, which was cleared when it rebooted before 2026-12-03 07:36 local time. A disk-wide search for the file names found no surviving copy. Nothing here is reconstructed or substituted.

What survives:
- Two files were delivered to the owner through the Claude app on 2026-12-02: `FIRE-REVIEW-SHEET.png` (six key captures, defects labelled) and `INDEX.md` (sha256 of every capture and APK). If the owner still has them, they can be added to this folder unchanged.
- The findings, which were reported in the project thread and are summarised below.

## Round-1 APKs (sha256)

| APK | sha256 | Note |
|---|---|---|
| app.helix.mobile.cinema, clean build | 76c288630f4b98d0965f9868484607e1f36d5b641e51a9acab36e7f8db45dd6d | Crashed on launch: fixtures.json not packaged |
| app.helix.tv.cinema, clean build | eec7b4250774936b98e87108a20ec026adee75c024d3520f62f28b06d188bfbf | Same packaging defect |
| app.helix.mobile.cinema, workaround build (copyDemoAssets run in a separate invocation) | 494af8ee42b183557fb4aa0a3cacec2538551a2347b91dcfb9b77a00ad3e1355 | Captured in round 1 |
| app.helix.tv.cinema, workaround build | 695232945f154f3d1c08c4de5fe4eda61d1d9e47435a9e49a9f7479ac47fa104 | Not installed |

## Round-1 findings (fixed in acecea0d / 4c0bfb77; retested in round 2)

1. A clean build shipped without demo assets (`assets.srcDir(copyDemoAssets.map { it.destinationDir })` lost the task dependency), so the app crashed on launch.
2. Stale artwork on slot reuse (`Art.kt` `produceState` kept the previous bitmap when `uri` changed): the landscape Harbour Line Inspector showed The Cartographer's Daughter art; the Downloads "lease expiring" rows showed the wrong titles' art.
3. System Back with the Inspector open, or on any top-level tab, exited the app.
4. Screening forced landscape and left the user rotation lock rewritten (user_rotation 0 → 3); the Audio/Subtitles/Quality/Source row sat under the navigation bar; system bars stayed visible.

Minor: content under the status bar had no scrim; the DEMO chip covered the player's top-right label; the landscape review menu could not reach its lower items.
