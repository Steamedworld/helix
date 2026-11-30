# Wave V native API additions

| Route | Notes |
|---|---|
| `GET /api/v1/nodes/legacy-migration` | Admin. Read-only report of legacy (Home-wide token) peers and the state of their scoped replacements. No credentials returned. |
| `GET /api/v1/downloads/capabilities` | Native device session. Qualities, lease terms, federation flag, honest-limits notice. |
| `POST /api/v1/downloads/authorize` | Native device session. `{mediaItemId, quality}` → a lease (id, size, SHA-256, expiry). Needs `can_download`. |
| `GET /api/v1/downloads/` | Native device session. This device's live leases. |
| `GET /api/v1/downloads` | Same as above (no trailing slash). |
| `POST /api/v1/downloads/:id/renew` | Native device session that owns the lease; refused once permission/device is gone. |
| `DELETE /api/v1/downloads/:id` | Release a lease (the user removed the copy). |
| `GET /api/v1/downloads/:id/file` | Native device session that owns the lease. Range-capable bytes, `Digest` header, no URL credential. |
| `POST /api/v1/cast/receiver` | Native TV device session. Opt this TV in/out as a receiver (`enabled`, `autoAccept`). |
| `GET /api/v1/cast/receivers` | Native device session. The member's own live receivers only. |
| `POST /api/v1/cast/handoffs` | Native device session (controller). Hand a title + place to one of the member's receivers. |
| `GET /api/v1/cast/inbox` | Native TV session (receiver). Pending handoffs; doubles as presence heartbeat. |
| `GET /api/v1/cast/handoffs/:id` | Controller or receiver of that handoff. |
| `POST /api/v1/cast/handoffs/:id/respond` | Receiver accepts or declines. |
| `POST /api/v1/cast/handoffs/:id/status` | Receiver reports state/position; answer carries the latest controller command. |
| `POST /api/v1/cast/handoffs/:id/command` | Controller: play, pause, seek, stop. |
| `POST /api/v1/cast/handoffs/:id/return` | Controller: end remote playback and learn the confirmed place. |
| `POST /api/v1/cast/external-grant` | Native device session. 10-minute, file-scoped, session-bound stream URL for an external receiver (foundation; no production receiver registered). |
