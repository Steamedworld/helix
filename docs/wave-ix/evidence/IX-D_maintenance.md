# IX-D Maintenance actions (commit dbffe3c4)

Maintenance actions run through the same preview, approval and verified-execution path as IX-B: journal checkpoint, failed-lookup retry, search rebuild, idle converted-copy clearing (destructive, typed phrase), audit pruning with the owner's retention classes, and a read-only health re-run. Hold-for-removal is report-only (no quarantine). Work is bounded by named job classes and deferred while playback or conversion is active.

* Tests: `adminActions.test.ts`, `adminStorage.test.ts`. Gate: `admin_action_authorization`.
