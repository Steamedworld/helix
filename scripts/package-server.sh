#!/usr/bin/env bash
# Builds the Helix server + web release artifact from the exact committed revision (Wave X-A).
# Output in ${1:-dist-release}: helix-server-<rev>.tar.gz (deterministic: sorted, fixed mtime/owner, gzip -n),
# SHA256SUMS and release-manifest.json. It signs nothing, uploads nothing and generates no keys.
# The artifact has no node_modules: install on the target with `pnpm install --prod --frozen-lockfile` (see docs/wave-x).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="$(mkdir -p "${1:-dist-release}" && cd "${1:-dist-release}" && pwd)"
if [ -n "$(git status --porcelain --untracked-files=no)" ] && [ "${ALLOW_DIRTY:-0}" != 1 ]; then echo "refusing: working tree is dirty (commit first, or ALLOW_DIRTY=1 for a dev-only build marked dirty)" >&2; exit 2; fi
REV="$(git rev-parse HEAD)"; SHORT="${REV:0:8}"; EPOCH="$(git log -1 --format=%ct)"
pnpm install --frozen-lockfile >/dev/null
pnpm build >/dev/null
STAGE="$(mktemp -d)"; trap 'rm -rf "$STAGE"' EXIT
D="$STAGE/helix-server-$SHORT"; mkdir -p "$D/packages/backend" "$D/packages/frontend" "$D/packages/shared"
# Ship only what the server runs: not the compiled benchmarks, qualification scripts or tests that the build also emits.
mkdir -p "$D/packages/backend/dist/backend"
cp -r packages/backend/dist/backend/src "$D/packages/backend/dist/backend/"
cp -r packages/backend/dist/shared "$D/packages/backend/dist/"
cp -r packages/backend/drizzle packages/backend/package.json "$D/packages/backend/"
cp -r packages/frontend/dist "$D/packages/frontend/"; cp packages/frontend/package.json "$D/packages/frontend/"
cp packages/shared/package.json "$D/packages/shared/"; cp -r packages/shared/dist "$D/packages/shared/" 2>/dev/null || true
cp package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc .pnpmfile.cjs LICENSE "$D/"
echo "$REV" > "$D/REVISION"
TAR="$OUT/helix-server-$SHORT.tar.gz"
( cd "$STAGE" && tar --sort=name --mtime="@$EPOCH" --owner=0 --group=0 --numeric-owner -cf - "helix-server-$SHORT" | gzip -n -9 > "$TAR" )
( cd "$OUT" && sha256sum "helix-server-$SHORT.tar.gz" > SHA256SUMS )
( cd packages/backend && npx tsx scripts/release-manifest.ts --artifacts "$OUT" --out "$OUT/release-manifest.json" $([ "${ALLOW_DIRTY:-0}" = 1 ] && echo --allow-dirty) )
cat "$OUT/SHA256SUMS"
