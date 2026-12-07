#!/usr/bin/env bash
# Wave VIII-R owner review: starts the SYNTHETIC Helix review Home and the built web frontend so you can click through every
# intelligence screen yourself. Loopback only (127.0.0.1), no real library, no model, no outbound network use. Stop with Ctrl+C.
# Run from the root of the repository checkout:   bash scripts/owner-review.sh
set -euo pipefail
[ -f pnpm-workspace.yaml ] || { echo "Run this from the root of the helix repository checkout."; exit 1; }
pnpm install --frozen-lockfile
pnpm --filter @helix/frontend exec vite build
pnpm --filter @helix/backend exec tsx tests/browser/intelligenceVisualReview.ts --serve
