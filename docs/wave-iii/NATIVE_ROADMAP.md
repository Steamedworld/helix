# Native-client roadmap

1. **Device tokens.** Per-device, revocable bearer tokens (hashed at rest, shown once, scoped to the viewer). Removes the cookie dependency. Needs a migration and admin UI. Contract test `KNOWN GAP` flips when done.
2. **Stable API version header** and an OpenAPI description generated from the route table (the inventory in NATIVE_API.md is the seed).
3. **Capability profile v2:** `hdr`, `dolbyVision`, `maxBitDepth`, bitmap-subtitle rendering, audio passthrough list, so native players can direct play more and skip burn-in.
4. **Resume and progress:** reuse the existing watch-state and failover routes; add idempotency keys.
5. **Pairing from a phone:** reuse the invite flow with a QR payload.
6. **Remote-control UX** for TV apps: the web UI's focus order and 36px targets at ≥1700px are the starting point; add spatial navigation.
7. Physical checks P5, P7, P10 before declaring any native client ready.
