# Source-controlled sharing

The source Home is the authority over its own media. Establishing trust (pairing) and granting media access are two separate decisions.

## Model

`peer_library_grants(node_id, library_id, can_view, can_play, granted_at, updated_at)` on the source.

| Permission | Allows | Notes |
|---|---|---|
| none (no row) | nothing | The library does not exist as far as that Home can tell. |
| `can_view` ("Browse only") | library name and item count, item metadata, artwork, file listing (size/name/codec facts of versions) | Discover and read metadata are one permission. |
| `can_play` ("Browse and play") | everything in `can_view`, plus playback authorisation, streaming, signed stream URLs and watch-progress exchange | Always implies `can_view`. |

Progress exchange additionally keeps the Wave II bilateral opt-in (both Homes enable it); the grant is an *extra* condition, never a substitute.

A relationship created from an invitation starts with **no grants**. Successful pairing, a healthy connection and capability negotiation reveal nothing about the catalog (`/federation/health` and `/capabilities` carry only Home identity and feature flags).

## Which credentials are scoped

| Credential | Scope |
|---|---|
| Relationship credential (invitation pairing) | Scoped by `peer_library_grants`. |
| Legacy Home-wide token (manual pairing) | **Unscoped**, exactly as before. It authenticates the Home, not a relationship, so no per-peer policy can bind it. It is reported as `mode: "legacy"` and cannot be given grants. |

A legacy token never bypasses scoping for a scoped relationship: the two credentials are independent, and a scoped peer's access is decided only by its own grants.

### Migration path for established installations

Nothing breaks automatically. To move a manually paired Home to scoped sharing: (1) the source admin creates an invitation, (2) the other Home accepts it (it becomes a second, scoped relationship), (3) the source admin shares the wanted libraries, (4) once confirmed, the source admin revokes the Home-wide token (`Settings → Trusted Homes → Federation token → Revoke`) and any manual pairings that still use it. Revoking the token disconnects every legacy peer at once, so do it only when all have migrated.

## Enforcement (all on the source, before any data is read for the response)

| Surface | Unauthorised behaviour |
|---|---|
| `GET /federation/catalog` (full and `?since=`) | Library, items, versions, files and tombstones of unshared libraries are not selected at all. The response carries `scope.libraryIds`, the authoritative list. |
| `GET /federation/media/:id/artwork/:kind` | 404 `Media item not found`, identical to a nonexistent id. |
| `POST /federation/playback-intent` | `{status:"unavailable", reason:"file_missing"}`, identical to a nonexistent item or file. |
| `GET/HEAD /federation/media/:id/stream` | 404 `Media file not found`. |
| Signed stream URL (`/media-files/:id/stream?token=`) | The token names the relationship; every request re-checks that the relationship is un-revoked and the library still has `can_play`. Withdrawal or revocation denies the next request. |
| `GET /federation/media/:id/remote-progress`, `PUT …/watch-progress` | 404 `Media item not found`. |
| Subtitle/audio access | Delivered through the stream surface above; there is no separate federated file route. |

A denied request is recorded as an `sharing_access_denied` audit event (surface name only; never identifiers of the unshared item).

A scoped peer's incremental sync includes the **full** contents of any library granted after `since`, and the viewer re-fetches a full catalog if the scope names a library it has not imported (clock-skew safe).

## Revocation and synchronisation

Removing a grant (or revoking the relationship, which removes all grants):

1. Denies new source access on the very next request.
2. On the viewer's next sync, `importCatalog` removes every imported library, item, version and file the source's `scope` no longer lists. Local search (rebuilt after removal), source alternatives, recommendations and "also on" cards are all derived from those rows and disappear with them. Remote artwork is proxied and never stored, so no cache needs clearing.
3. A full scoped sync also drops items the source no longer lists.
4. Stale catalog data cannot obtain playback: the source refuses new authorisation regardless of what the viewer remembers.

Not claimed: an untrusted peer that already copied metadata keeps it. Viewing history for removed items follows the existing cascade rule (items removed by a tombstone remove their per-member progress rows too). Original media files are never touched by any of this.

## Operator surface

`Trusted Homes → Connected Homes → Manage sharing` shows the libraries, a per-library choice (Not shared / Browse only / Browse and play), plain-language effects, and the last 20 sharing audit events. API: `GET /api/v1/nodes/:id/sharing`, `PUT|DELETE /api/v1/nodes/:id/sharing/libraries/:libraryId` (admin only).
