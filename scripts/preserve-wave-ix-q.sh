#!/usr/bin/env bash
# Wave IX-Q preservation: standalone, age-encrypted recovery archive of the qualified administration source.
#
#   bash scripts/preserve-wave-ix-q.sh --out DIR --recipients FILE --evidence-dir DIR [--evidence-dir DIR ...] [--apk FILE ...]
#   bash scripts/preserve-wave-ix-q.sh --verify ARCHIVE --identity FILE   (decrypt, check manifest, restore from the bundle, check ancestry)
#
# FILE for --recipients holds PUBLIC age recipients (age1...). The private identity is never read, written or stored here, except that
# --verify uses the identity file YOU supply. Nothing is uploaded; copying the archive elsewhere and checking a read-back checksum is separate.
set -euo pipefail
QUALIFIED=b60eee39          # the one source revision all 50 gates, backend, frontend, native and browser results were produced at
PREV_HEAD=330ce6c7          # Wave IX final remote head before IX-Q
IX_SOURCE=21184df1          # Wave IX final source/test changes
BASELINE=05136560           # protected Wave VIII baseline
die() { echo "ERROR: $*" >&2; exit 1; }
sha() { (cd "$1" && find . -type f ! -name MANIFEST.sha256 -print0 | sort -z | xargs -0 sha256sum); }

if [ "${1:-}" = "--verify" ]; then
  ARCH="$2"; [ "${3:-}" = "--identity" ] || die "--verify needs --identity FILE"; ID="$4"
  T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
  age -d -i "$ID" "$ARCH" | gzip -dc | tar -x -C "$T"        # authenticated encryption: a modified archive fails here
  S=$(echo "$T"/*/); (cd "$S" && sha256sum -c MANIFEST.sha256 --quiet) || die "manifest check FAILED"; echo "manifest: all files match"
  git clone -q "$S/helix-full.bundle" "$T/restore" || die "bundle does not restore"
  git -C "$T/restore" fsck --connectivity-only >/dev/null 2>&1 || die "restored repository is incomplete"
  for r in $BASELINE $IX_SOURCE $PREV_HEAD $QUALIFIED; do git -C "$T/restore" cat-file -e "$r^{commit}" || die "$r missing after restore"; done
  git -C "$T/restore" merge-base --is-ancestor "$BASELINE" "$(cat "$S/CANDIDATE_REVISION")" || die "baseline is not an ancestor of the candidate"
  git -C "$T/restore" merge-base --is-ancestor "$QUALIFIED" "$(cat "$S/CANDIDATE_REVISION")" || die "qualified revision is not an ancestor of the candidate"
  echo "bundle: baseline, Wave IX source, previous head and qualified revision all restorable; history complete"; echo "VERIFIED"; exit 0
fi

OUT=""; REC=""; EVID=(); APKS=()
while [ $# -gt 0 ]; do case "$1" in --out) OUT="$2"; shift 2;; --recipients) REC="$2"; shift 2;; --evidence-dir) EVID+=("$2"); shift 2;; --apk) APKS+=("$2"); shift 2;; *) die "unknown argument $1";; esac; done
[ -n "$OUT" ] && [ -f "$REC" ] || die "need --out DIR and --recipients FILE"
grep -q '^age1' "$REC" || die "recipients file has no age1... public recipient"
grep -qi 'AGE-SECRET-KEY' "$REC" && die "that file contains a PRIVATE key; give only public recipients"
[ -z "$(git status --porcelain)" ] || die "working tree is not clean"
[ "$(git rev-parse --is-shallow-repository)" = "false" ] || die "this clone is shallow; run: git fetch --unshallow"
REV=$(git rev-parse HEAD); R8=${REV:0:8}
for r in $BASELINE $IX_SOURCE $PREV_HEAD $QUALIFIED; do git cat-file -e "$r^{commit}" || die "$r is not in this clone"; git merge-base --is-ancestor "$r" "$REV" || die "$r is not an ancestor of HEAD"; done
git diff --name-only "$QUALIFIED" "$REV" | grep -vE '^docs/|^scripts/preserve-wave-ix-q.sh$' | grep -q . && die "files other than documentation/preservation script changed after the qualified revision"
NAME="helix-wave-ix-q-$R8"; STAGE="$OUT/stage/$NAME"; rm -rf "$STAGE"; mkdir -p "$STAGE"/{evidence,apk,docs,source}

# 1. full-history recovery bundle and its verification
git update-ref refs/preserve/wave-viii-baseline "$BASELINE"; git update-ref refs/preserve/wave-ix-source "$IX_SOURCE"
git update-ref refs/preserve/wave-ix-previous-head "$PREV_HEAD"; git update-ref refs/preserve/wave-ix-q-qualified-source "$QUALIFIED"; git update-ref refs/preserve/candidate "$REV"
REFS=(HEAD $(git for-each-ref --format="%(refname)" refs/preserve/ refs/heads/ refs/remotes/github/integration/ refs/remotes/github/master 2>/dev/null))
git bundle create "$STAGE/helix-full.bundle" "${REFS[@]}" >/dev/null 2>&1
git bundle verify "$STAGE/helix-full.bundle" >/dev/null 2>&1 || die "bundle does not verify"
echo "$REV" > "$STAGE/CANDIDATE_REVISION"; echo "$QUALIFIED" > "$STAGE/QUALIFIED_SOURCE_REVISION"

# 2. exact qualified source tree
git archive --format=tar "$QUALIFIED" | gzip -n > "$STAGE/source/helix-source-$QUALIFIED.tar.gz"

# 3. records
{ echo "qualified source revision (all gates ran here): $QUALIFIED"; echo "candidate (documentation-only commits after it): $REV"; echo "previous Wave IX head: $PREV_HEAD"; echo "Wave IX source: $IX_SOURCE"; echo "protected Wave VIII baseline: $BASELINE"
  echo; echo "commits baseline..candidate (count): $(git rev-list --count "$BASELINE..$REV")"; echo; echo "commits after the qualified revision:"; git log --oneline "$QUALIFIED..$REV"
  echo; echo "files changed after the qualified revision:"; git diff --name-only "$QUALIFIED" "$REV"; echo; echo "refs in bundle:"; git bundle list-heads "$STAGE/helix-full.bundle"; } > "$STAGE/REVISIONS_AND_ANCESTRY.txt"
cp -r docs/wave-ix docs/wave-ix-q "$STAGE/docs/"
for d in "${EVID[@]:-}"; do [ -n "$d" ] && [ -d "$d" ] && cp -r "$d" "$STAGE/evidence/$(basename "$d")"; done
for a in "${APKS[@]:-}"; do [ -n "$a" ] && [ -f "$a" ] && cp "$a" "$STAGE/apk/"; done
(cd "$STAGE/apk" && ls *.apk >/dev/null 2>&1 && sha256sum *.apk > APK_SHA256SUMS.txt || echo "no APKs supplied" > APK_NONE.txt)

# 4. refuse to package anything that looks like a secret
if grep -rIlE 'AGE-SECRET-KEY|-----BEGIN [A-Z ]*PRIVATE KEY|ghp_[A-Za-z0-9]{20,}|sk-ant-[A-Za-z0-9]{10,}' "$STAGE" 2>/dev/null | grep -v '\.bundle$' | head -1 | grep -q .; then die "secret-like content found in the staging area"; fi
sha "$STAGE" > "$STAGE/MANIFEST.sha256"

# 5. archive and encrypt
mkdir -p "$OUT"; ARCH="$OUT/$NAME.tar.gz.age"
tar -C "$OUT/stage" -c "$NAME" | gzip -9 | age -R "$REC" -o "$ARCH"
(cd "$OUT" && sha256sum "$(basename "$ARCH")" | tee "$(basename "$ARCH").sha256")
git bundle create "$OUT/$NAME.bundle" "${REFS[@]}" >/dev/null 2>&1; (cd "$OUT" && sha256sum "$NAME.bundle" | tee "$NAME.bundle.sha256")
echo "Encrypted archive: $ARCH"
echo "Verify with your identity:  bash scripts/preserve-wave-ix-q.sh --verify '$ARCH' --identity <your age identity file>"
