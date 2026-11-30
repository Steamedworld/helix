# Legacy Trusted Home credentials → scoped relationships

Wave IV changes nothing about federation credentials and never gives them to clients. Native device sessions (`hxa_`/`hxr_`) are a separate credential family from federation, invitation, relationship, signed-stream and viewer-identity credentials.

**Seeing what is legacy** (admin only): `Settings → Trusted Homes` shows each peer's sharing mode (`scoped`, `viewer`, or `legacy`); the admin overview reports `legacyCredentialConfigurations`. A legacy (manual Home-wide-token) peer keeps its pre-Wave-III, unscoped access until re-paired; it can never be given per-library grants.

**Migrating a peer (no downtime, nothing destructive):**
1. Source admin creates a Trusted Home invitation for the peer.
2. Peer admin accepts it (a second, scoped relationship appears; the legacy one keeps working).
3. Source admin shares only the intended libraries (view/play separately).
4. Peer confirms playback through the scoped relationship.
5. Source admin revokes the Home-wide token (`Settings → Trusted Homes → Federation token → Revoke`) once **every** legacy peer has migrated; revocation disconnects all remaining legacy peers at once.

**Native clients during migration:** unaffected. They only talk to their own Home; remote titles are proxied or signed by that Home, so a client never holds a peer's credential. Revoking a legacy token does not sign any device session out.

**Rollback:** until step 5, delete the new scoped relationship and the legacy one continues unchanged. Step 5 can be undone only by re-pairing.
