# Native-client API contract inventory (Wave III, Phase 5)

Generated from the live route table by `tests/helpers/apiInventory.ts`. `tests/nativeApiContract.test.ts` fails if a route is missing from this page, if any non-public route answers an anonymous request with data, or if an admin route accepts an ordinary user.

## Contract rules
- Success: `{ "ok": true, "data": ... }`. Failure: `{ "ok": false, "error": "<message>" }` with an HTTP status. Messages never contain paths, credentials or internal identifiers.
- Auth responses carry `user.displayName` (camelCase). The web UI normalises it to `display_name`; a native client should read `displayName`.
- **Sessions are cookie-only today** (`helix_session`). A `Bearer` session token is rejected (tested). Native clients therefore need either a cookie jar or the planned device-token flow (see NATIVE_ROADMAP.md).
- Playback: `POST /api/v1/media/:id/playback-decision` with a client capability profile (`containers`, `videoCodecs`, `audioCodecs`, `maxHeight`, `hdr`) returns the strategy, a signed `streamUrl`, tracks and `burnedSubtitle`/`tonemap`. Signed URLs expire; re-request the decision to refresh.
- Failover: `POST /api/v1/media/:id/failover` is advisory and writes nothing; the client chooses a copy and resumes at `resumeAt`.
- Federation routes are Home-to-Home and are **not** for clients.

## Minimum native set (marked ★ below)

- ★ `GET /api/v1/auth/status`
- ★ `GET /api/v1/home`
- ★ `GET /api/v1/libraries`
- ★ `GET /api/v1/media-files/:id/stream`
- ★ `GET /api/v1/media-files/:id/subtitles/:streamId`
- ★ `GET /api/v1/media-files/:id/transcode`
- ★ `GET /api/v1/media/:id/sources`
- ★ `GET /api/v1/search`
- ★ `POST /api/v1/auth/login`
- ★ `POST /api/v1/auth/logout`
- ★ `POST /api/v1/media/:id/failover`
- ★ `POST /api/v1/media/:id/playback-decision`

## Public (no credentials) (8)

| Route | Native |
|---|---|
| `POST /api/v1/auth/login` | ★ |
| `POST /api/v1/auth/setup` |  |
| `GET /api/v1/auth/status` | ★ |
| `GET /api/v1/config` |  |
| `POST /api/v1/federation/invites/consume` |  |
| `POST /api/v1/federation/invites/verify` |  |
| `GET /api/v1/health` |  |
| `POST /api/v1/webhooks/:integrationId/:token` |  |

## Signed-in session (cookie `helix_session`) (121)

| Route | Native |
|---|---|
| `POST /api/v1/auth/change-password` |  |
| `POST /api/v1/auth/logout` | ★ |
| `GET /api/v1/auth/me` |  |
| `DELETE /api/v1/collections/:id/items/:itemId` |  |
| `POST /api/v1/collections/:id/items` |  |
| `PUT /api/v1/collections/:id/order` |  |
| `DELETE /api/v1/collections/:id` |  |
| `GET /api/v1/collections/:id` |  |
| `PATCH /api/v1/collections/:id` |  |
| `GET /api/v1/collections` |  |
| `POST /api/v1/collections` |  |
| `POST /api/v1/enrichment-queue/clear` |  |
| `POST /api/v1/enrichment-queue/enqueue` |  |
| `POST /api/v1/enrichment-queue/retry-failed` |  |
| `GET /api/v1/enrichment-queue/stats` |  |
| `GET /api/v1/episodes/:id/next` |  |
| `GET /api/v1/episodes/:id` |  |
| `GET /api/v1/genres` |  |
| `GET /api/v1/home` | ★ |
| `GET /api/v1/integrations/:id/items` |  |
| `POST /api/v1/integrations/:id/sync` |  |
| `POST /api/v1/integrations/:id/test` |  |
| `POST /api/v1/integrations/:id/webhook-secret` |  |
| `DELETE /api/v1/integrations/:id` |  |
| `GET /api/v1/integrations/:id` |  |
| `PATCH /api/v1/integrations/:id` |  |
| `GET /api/v1/integrations/` |  |
| `POST /api/v1/integrations/` |  |
| `GET /api/v1/integrations` |  |
| `POST /api/v1/integrations` |  |
| `DELETE /api/v1/libraries/:id/permissions/:userId` |  |
| `PUT /api/v1/libraries/:id/permissions/:userId` |  |
| `GET /api/v1/libraries/:id/permissions` |  |
| `GET /api/v1/libraries/:id/scan-status` |  |
| `POST /api/v1/libraries/:id/scan/cancel` |  |
| `POST /api/v1/libraries/:id/scan` |  |
| `DELETE /api/v1/libraries/:id` |  |
| `GET /api/v1/libraries/:id` |  |
| `PUT /api/v1/libraries/:id` |  |
| `GET /api/v1/libraries/` |  |
| `POST /api/v1/libraries/` |  |
| `GET /api/v1/libraries` | ★ |
| `POST /api/v1/libraries` |  |
| `DELETE /api/v1/me/history/:id` |  |
| `GET /api/v1/me/history` |  |
| `GET /api/v1/me/preferences` |  |
| `PUT /api/v1/me/preferences` |  |
| `GET /api/v1/me/recommendations` |  |
| `DELETE /api/v1/me/watchlist/:id` |  |
| `GET /api/v1/me/watchlist/:id` |  |
| `PUT /api/v1/me/watchlist/:id` |  |
| `GET /api/v1/me/watchlist` |  |
| `GET /api/v1/media/:id/collections` |  |
| `GET /api/v1/media/:id/credits` |  |
| `POST /api/v1/media/:id/failover` | ★ |
| `GET /api/v1/media/:id/files` |  |
| `POST /api/v1/media/:id/metadata/match` |  |
| `POST /api/v1/media/:id/metadata/refresh` |  |
| `GET /api/v1/media/:id/metadata/search` |  |
| `PATCH /api/v1/media/:id/metadata` |  |
| `POST /api/v1/media/:id/playback-decision` | ★ |
| `GET /api/v1/media/:id/playback-source` |  |
| `GET /api/v1/media/:id/sources` | ★ |
| `GET /api/v1/media/:id/versions` |  |
| `GET /api/v1/media/:id` |  |
| `GET /api/v1/media/` |  |
| `GET /api/v1/media` |  |
| `POST /api/v1/metadata/enrich` |  |
| `GET /api/v1/metadata/providers` |  |
| `GET /api/v1/nodes/:id|:nodeId/access-summary` |  |
| `DELETE /api/v1/nodes/:id|:nodeId/access` |  |
| `PUT /api/v1/nodes/:id|:nodeId/access` |  |
| `GET /api/v1/nodes/:id|:nodeId/check` |  |
| `GET /api/v1/nodes/:id|:nodeId/media/:mediaId/playback-source` |  |
| `GET /api/v1/nodes/:id|:nodeId/media/:mediaId/remote-progress` |  |
| `GET /api/v1/nodes/:id|:nodeId/media/:mediaId/stream` |  |
| `POST /api/v1/nodes/:id|:nodeId/revoke-relationship` |  |
| `POST /api/v1/nodes/:id|:nodeId/rotate-credential` |  |
| `PATCH /api/v1/nodes/:id|:nodeId/settings` |  |
| `DELETE /api/v1/nodes/:id|:nodeId/sharing/libraries/:libraryId` |  |
| `PUT /api/v1/nodes/:id|:nodeId/sharing/libraries/:libraryId` |  |
| `GET /api/v1/nodes/:id|:nodeId/sharing` |  |
| `POST /api/v1/nodes/:id|:nodeId/sync` |  |
| `POST /api/v1/nodes/:id|:nodeId/test` |  |
| `DELETE /api/v1/nodes/:id|:nodeId` |  |
| `GET /api/v1/nodes/:id|:nodeId` |  |
| `PATCH /api/v1/nodes/:id|:nodeId` |  |
| `GET /api/v1/nodes/` |  |
| `POST /api/v1/nodes/pending-revocations/:id/retry` |  |
| `GET /api/v1/nodes/pending-revocations` |  |
| `POST /api/v1/nodes/` |  |
| `GET /api/v1/nodes` |  |
| `POST /api/v1/nodes` |  |
| `PATCH /api/v1/playback-sessions/:id` |  |
| `POST /api/v1/playback-sessions/` |  |
| `POST /api/v1/playback-sessions` |  |
| `GET /api/v1/search/providers` |  |
| `GET /api/v1/search` | ★ |
| `GET /api/v1/seasons/:id/episodes` |  |
| `GET /api/v1/shows/:id/progress` |  |
| `GET /api/v1/shows/:id/seasons` |  |
| `GET /api/v1/shows/:id/up-next` |  |
| `GET /api/v1/shows/:id` |  |
| `GET /api/v1/shows/` |  |
| `GET /api/v1/shows` |  |
| `DELETE /api/v1/trusted-home-invites/:id` |  |
| `GET /api/v1/trusted-home-invites/` |  |
| `POST /api/v1/trusted-home-invites/` |  |
| `GET /api/v1/trusted-home-invites` |  |
| `POST /api/v1/trusted-home-invites` |  |
| `POST /api/v1/trusted-homes/accept-invite` |  |
| `POST /api/v1/users/:id/reset-password` |  |
| `DELETE /api/v1/users/:id` |  |
| `PATCH /api/v1/users/:id` |  |
| `GET /api/v1/users/` |  |
| `POST /api/v1/users/` |  |
| `GET /api/v1/users` |  |
| `POST /api/v1/users` |  |
| `GET /api/v1/watchstate/:media_item_id` |  |
| `PUT /api/v1/watchstate/:media_item_id` |  |
| `GET /api/v1/watchstate/continue-watching` |  |

## Admin session (7)

| Route | Native |
|---|---|
| `GET /api/v1/admin/audit-events` |  |
| `POST /api/v1/admin/playback/capabilities/qualify` |  |
| `GET /api/v1/admin/playback/capabilities` |  |
| `POST /api/v1/admin/playback/probe` |  |
| `POST /api/v1/admin/search/rebuild` |  |
| `GET /api/v1/admin/sync-diagnostics` |  |
| `POST /api/v1/admin/trusted-home-audit-events/prune` |  |

## Signed, expiring token in the URL (`?token=`) (5)

| Route | Native |
|---|---|
| `GET /api/v1/media-files/:id/stream` | ★ |
| `GET /api/v1/media-files/:id/subtitles/:streamId` | ★ |
| `GET /api/v1/media-files/:id/transcode` | ★ |
| `GET /api/v1/media/:id/artwork/:kind` |  |
| `GET /api/v1/nodes/:id|:nodeId/media/:mediaId/artwork/:kind` |  |

## Trusted Home credential (Bearer, per relationship) (15)

| Route | Native |
|---|---|
| `GET /api/v1/federation/capabilities` |  |
| `GET /api/v1/federation/catalog` |  |
| `GET /api/v1/federation/health` |  |
| `GET /api/v1/federation/media/:id/artwork/:kind` |  |
| `GET /api/v1/federation/media/:id/availability` |  |
| `GET /api/v1/federation/media/:id/remote-progress` |  |
| `GET /api/v1/federation/media/:id/stream` |  |
| `PUT /api/v1/federation/media/:id/watch-progress` |  |
| `POST /api/v1/federation/playback-intent` |  |
| `POST /api/v1/federation/relationship/rotate/confirm` |  |
| `POST /api/v1/federation/relationship/rotate` |  |
| `DELETE /api/v1/federation/relationship` |  |
| `DELETE /api/v1/federation/token` |  |
| `GET /api/v1/federation/token` |  |
| `POST /api/v1/federation/token` |  |
