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
