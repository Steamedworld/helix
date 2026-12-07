#!/usr/bin/env bash
# Wave VIII-R preservation (extra milestones: --ref name=rev, e.g. --ref wave-viii-final-source=d8e0b41c): builds the recovery package for an admitted revision and encrypts it with age.
#
#   bash scripts/preserve-wave-viii-r.sh --out DIR --recipients FILE [--evidence-dir DIR ...] [--apk FILE ...]
#   bash scripts/preserve-wave-viii-r.sh --verify ARCHIVE --identity FILE      (decrypt, check manifest, restore from the bundle)
#
# The recipients file holds PUBLIC age recipients (age1...). The private identity (recovery key) is never read, written or stored by this
# script, except in --verify where YOU supply it. Never put keys, credentials, library exports or unrelated project data in --evidence-dir.
# Nothing is uploaded; copying the archive to Drive or a drive and checking a read-back checksum is a separate step you do and confirm.
set -euo pipefail
ADMITTED=131054fe86812d1a302033232f1d7af55284d26d   # Wave VIII software-qualified milestone
WAVE_VII=3941243a                                    # Wave VII, preserved separately
die() { echo "ERROR: $*" >&2; exit 1; }
zst() { if command -v zstd >/dev/null; then zstd -T0 -19 -q; else python3 -c 'import sys,zstandard;c=zstandard.ZstdCompressor(level=19,threads=-1);c.copy_stream(sys.stdin.buffer,sys.stdout.buffer)'; fi; }
unzst() { if command -v zstd >/dev/null; then zstd -d -q; else python3 -c 'import sys,zstandard;zstandard.ZstdDecompressor().copy_stream(sys.stdin.buffer,sys.stdout.buffer)'; fi; }
sha() { (cd "$1" && find . -type f ! -name MANIFEST.sha256 -print0 | sort -z | xargs -0 sha256sum); }

if [ "${1:-}" = "--verify" ]; then
  ARCH="$2"; [ "${3:-}" = "--identity" ] || die "--verify needs --identity FILE"; ID="$4"
  T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
  age -d -i "$ID" "$ARCH" | unzst | tar -x -C "$T"            # authenticated encryption: a modified archive fails here
  S=$(echo "$T"/*/); (cd "$S" && sha256sum -c MANIFEST.sha256 --quiet) || die "manifest check FAILED"; echo "manifest: all files match"
  git clone -q "$S/helix-full.bundle" "$T/restore" || die "bundle does not restore"
  git -C "$T/restore" fsck --connectivity-only >/dev/null 2>&1 || die "restored repository is incomplete"
  git -C "$T/restore" cat-file -e "$ADMITTED^{commit}" || die "admitted revision missing after restore"; echo "bundle: $ADMITTED restorable, history complete"
  git -C "$T/restore" merge-base --is-ancestor "$ADMITTED" "$(cat "$S/CANDIDATE_REVISION")" || die "ancestry check failed"; echo "ancestry: admitted revision is an ancestor of the candidate"
  echo "VERIFIED"; exit 0
fi

OUT=""; REC=""; EVID=(); APKS=(); XREFS=()
while [ $# -gt 0 ]; do case "$1" in --out) OUT="$2"; shift 2;; --recipients) REC="$2"; shift 2;; --evidence-dir) EVID+=("$2"); shift 2;; --apk) APKS+=("$2"); shift 2;; --ref) XREFS+=("$2"); shift 2;; *) die "unknown option $1";; esac; done
[ -n "$OUT" ] && [ -f "$REC" ] || die "need --out DIR and --recipients FILE"
grep -q '^age1' "$REC" || die "recipients file has no age1... public recipient"
grep -qi 'AGE-SECRET-KEY' "$REC" && die "that file contains a PRIVATE key; give only public recipients"
[ -z "$(git status --porcelain)" ] || die "working tree is not clean"
REV=$(git rev-parse HEAD); R8=${REV:0:8}
git cat-file -e "$ADMITTED^{commit}" || die "admitted revision $ADMITTED is not in this clone (fetch it first)"
git merge-base --is-ancestor "$ADMITTED" "$REV" || die "candidate does not descend from the admitted revision"
NAME="helix-wave-viii-r-$R8"; STAGE="$OUT/stage/$NAME"; rm -rf "$STAGE"; mkdir -p "$STAGE"/{evidence,apk,docs}

# 1. standalone full recovery bundle (complete history: integration branches, master, the candidate and the two preserved milestones) and its verification
git update-ref refs/preserve/wave-viii-admitted "$ADMITTED"
git update-ref refs/preserve/wave-vii "$(git rev-parse "$WAVE_VII^{commit}" 2>/dev/null || echo "$ADMITTED")"
git update-ref refs/preserve/candidate "$REV"
for x in "${XREFS[@]:-}"; do [ -n "$x" ] || continue; n=${x%%=*}; v=${x#*=}; git cat-file -e "$v^{commit}" || die "--ref $x: no such commit"; git update-ref "refs/preserve/$n" "$v"; done
[ "$(git rev-parse --is-shallow-repository)" = "false" ] || die "this clone is shallow; run: git fetch --unshallow"
REFS=(HEAD $(git for-each-ref --format="%(refname)" refs/preserve/))
for r in refs/remotes/origin/integration/helix-intelligence refs/remotes/origin/integration/helix-cinema-os refs/remotes/origin/master refs/heads/master; do git show-ref --verify -q "$r" && REFS+=("$r"); done
git bundle create "$STAGE/helix-full.bundle" "${REFS[@]}" >/dev/null 2>&1
git bundle verify "$STAGE/helix-full.bundle" >/dev/null 2>&1 || die "bundle does not verify"
echo "$REV" > "$STAGE/CANDIDATE_REVISION"

# 2. revision and ancestry records
{ echo "admitted (software-qualified milestone): $ADMITTED"; echo "candidate: $REV"; echo "wave VII: $WAVE_VII"
  echo "admitted is ancestor of candidate: yes"; echo; echo "commits admitted..candidate:"; git log --oneline "$ADMITTED..$REV"
  echo; echo "changed files admitted..candidate:"; git diff --stat "$ADMITTED" "$REV" | tail -60
  echo; echo "refs in bundle:"; git bundle list-heads "$STAGE/helix-full.bundle"; } > "$STAGE/REVISIONS_AND_ANCESTRY.txt"

# 3. documentation and evidence that live in the repository
cp -r docs/wave-viii "$STAGE/docs/"; cp -r packages/backend/bench/data "$STAGE/evidence/benchmark-data"
for d in "${EVID[@]:-}"; do [ -n "$d" ] && [ -d "$d" ] && cp -r "$d" "$STAGE/evidence/$(basename "$d")"; done
for a in "${APKS[@]:-}"; do [ -n "$a" ] && [ -f "$a" ] && cp "$a" "$STAGE/apk/" ; done
(cd "$STAGE/apk" && ls *.apk >/dev/null 2>&1 && sha256sum *.apk > APK_SHA256SUMS.txt || echo "no APKs supplied" > APK_NONE.txt)

# 4. refuse to package anything that looks like a secret
if grep -rIlE 'AGE-SECRET-KEY|-----BEGIN [A-Z ]*PRIVATE KEY|ghp_[A-Za-z0-9]{20,}|sk-ant-[A-Za-z0-9]{10,}' "$STAGE" 2>/dev/null | grep -v '\.bundle$' | head -1 | grep -q .; then die "secret-like content found in the staging area"; fi
sha "$STAGE" > "$STAGE/MANIFEST.sha256"

# 5. archive and encrypt (age: authenticated encryption; the recovery key stays with the owner)
mkdir -p "$OUT"; ARCH="$OUT/$NAME.tar.zst.age"
tar -C "$OUT/stage" -c "$NAME" | zst | age -R "$REC" -o "$ARCH"
sha256sum "$ARCH" | tee "$ARCH.sha256"
echo "Encrypted archive: $ARCH"
echo "Next: verify with your identity:  bash scripts/preserve-wave-viii-r.sh --verify '$ARCH' --identity <your age identity file>"
