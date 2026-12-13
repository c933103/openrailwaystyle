#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
source=$(cd "$1" && pwd)
mkdir -p "$2"
data=$(cd "$2" && pwd)
cd "$source"
top=verification/atlas-591
prior="$top/20261213-canvas-authored"
reflow="$top/20261213-canvas-reflow"
work="$top/20261213-separator"
test "$(git hash-object styles/flat-mongolian-label.mjs)" = 3188263bd41b788450e603f19afdbdf56de860e0
sha256sum -c "$prior/BASE.sha256"
mkdir -p "$work"
if [[ "$here" != "$source/$work" ]]; then cp "$here/"{paint,measure}.mjs "$work/"; fi
python3 "$prior/ordered-variant.py" "$source" "$data/guard"
(cd "$data/guard"; patch -p0 <"$source/$prior/marker-guard.patch")
python3 "$reflow/make-reflow.py" "$data/guard" "$data/control"
mkdir -p "$data/fixed"
cp "$data/control/flat-labels.mjs" "$data/fixed/"
python3 "$here/make-separator.py" "$data/control/flat-mongolian-label.mjs" "$data/fixed/flat-mongolian-label.mjs"
python3 "$here/make-separator.py" styles/flat-mongolian-label.mjs "$data/exact/flat-mongolian-label.mjs"
ff=${FIREFOX_EXECUTABLE:?set a Playwright-compatible Firefox executable}
unset FIREFOX_EXECUTABLE
export ATLAS_SINGLE_TEXT=1 ATLAS_CANVAS_SUPPRESS=1 ATLAS_ANCHOR=top ATLAS_SEPARATOR_FIXED="$data/exact"
run() {
 local k=$1 ver=$2 pos=$3; shift 3
 local label="$engine-$k-$ver-$pos"; mkdir -p "$data/$label"
 env "$@" ATLAS_NATIVE_CASE="$k" ATLAS_CANVAS_OVERRIDE="$data/$ver" ATLAS_LABEL_EVIDENCE_DIR="$data/$label" node "$work/paint.mjs" >"$data/$label.json" 2>"$data/$label.err"
}
for engine in chrome ff; do
 if [[ $engine == ff ]]; then export FIREFOX_EXECUTABLE="$ff"; fi
 node "$work/measure.mjs" >"$data/$engine-layout.json"
 for variant in control fixed; do
   for k in mvs legacy punct; do run "$k" "$variant" center; done
   run legacy "$variant" edge ATLAS_CANVAS_Y=497 ATLAS_CANVAS_X=610
 done
done
export ATLAS_ANCHOR=top,bottom,left,right
for variant in control fixed; do run legacy "$variant" alternates; done
python3 "$here/summarize.py" "$data"
