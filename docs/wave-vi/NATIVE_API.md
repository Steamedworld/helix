# Wave VI native API additions

Additive only; older clients keep working.

- `GET /api/v1/cast/adapters` — receiver family status (Helix TV, Google Cast, DLNA). `/cast/receivers?details=1` and `?includeUnavailable=1` extend the existing list.
- `GET /api/v1/downloads/estimate` — per-quality size estimates.
- `GET /api/v1/downloads/artifacts/:id` — artifact preparation status (202 "preparing" flow).
- `GET /api/v1/downloads/:id/tracks` — audio and subtitle tracks of a lease.
- `GET /api/v1/downloads/:id/subtitles/:streamId` — text subtitle for a lease.
- `POST /api/v1/nodes/legacy-migration/retire` — admin: retire the legacy Home-wide federation credential after verified replacements.
- `POST /api/v1/nodes/legacy-migration/verify-retired` — admin: confirm the retired credential is rejected.

Inventory entries (checked by tests):
`GET /api/v1/cast/adapters`
`GET /api/v1/downloads/estimate`
`GET /api/v1/downloads/artifacts/:id`
`GET /api/v1/downloads/:id/tracks`
`GET /api/v1/downloads/:id/subtitles/:streamId`
`POST /api/v1/nodes/legacy-migration/retire`
`POST /api/v1/nodes/legacy-migration/verify-retired`
