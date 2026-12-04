#!/usr/bin/env bash
# Checks that release APKs carry none of the Cinema OS demonstration: no :cinema-demo classes, no review fixtures or
# artwork, no simulation labels, and none of the fictional names and titles from the shared fixtures. Run it on each
# release APK; run it on a debug APK as the positive control (it must find the demonstration there and fail).
#   scripts/check-release-purity.sh <apk>...
# Exit 0 when every APK is clean, 1 when anything is found, 2 on a usage or input error.
set -euo pipefail
cd "$(dirname "$0")/.."
[ $# -ge 1 ] || { echo "usage: $0 <apk>..." >&2; exit 2; }
FIXTURES="../../packages/frontend/src/cinema/demo/fixtures.json"
[ -f "$FIXTURES" ] || { echo "missing $FIXTURES (needed to know the fictional names)" >&2; exit 2; }
python3 -I - "$FIXTURES" "$@" <<'EOF'
import json, re, sys, zipfile
fixtures, apks = sys.argv[1], sys.argv[2:]
F = json.load(open(fixtures))
names = set()
for m in F.get("MEMBERS", []): names.add(m.get("n", ""))
homes = F.get("HOMES", {})
for h in (homes.values() if isinstance(homes, dict) else homes):
    names.add(h.get("full", "")); names.add(h.get("n", ""))
for t in F.get("T", []):
    names.add(t.get("t", "")); names.add(t.get("d", ""))
    for c in t.get("cast", []): names.add(c[0] if c else "")
names.discard("This Home")   # the production label for the viewer's own Home
names = {n for n in names if isinstance(n, str) and len(n) >= 4}
labels = ["SIMULATED", "DEMO · ", "Simulate", "Demonstration", "LOSE CONNECTION"]
bad_entries = re.compile(r"^assets/(fixtures\.json|artIndex\.json|ART-NOTICE\.md|art/)")
status = 0
for apk in apks:
    found = []
    with zipfile.ZipFile(apk) as z:
        entries = z.namelist()
        found += [f"asset {e}" for e in entries if bad_entries.match(e)]
        dex = b"".join(z.read(e) for e in entries if re.fullmatch(r"classes\d*\.dex", e))
        if not dex: print(f"{apk}: no dex found", file=sys.stderr); sys.exit(2)
        res = z.read("resources.arsc") if "resources.arsc" in entries else b""
    blob = dex + res
    if b"Lapp/helix/cinema/demo/" in dex: found.append("class app.helix.cinema.demo.*")
    for l in labels:
        if l.encode() in blob: found.append(f"label {l!r}")
    for n in sorted(names):
        if n.encode() in blob and re.search(rb"(?<![A-Za-z])" + re.escape(n.encode()) + rb"(?![A-Za-z])", blob): found.append(f"fixture name {n!r}")
    if found:
        status = 1
        print(f"{apk}: DEMONSTRATION FOUND ({len(found)})"); [print("  " + f) for f in found[:40]]
    else:
        print(f"{apk}: clean ({len(names)} fixture names, {len(labels)} labels, demo classes and assets checked)")
sys.exit(status)
EOF
