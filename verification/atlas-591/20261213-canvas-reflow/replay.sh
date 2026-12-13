#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
checkout=$(cd "$1" && pwd)
mkdir -p "$2"
out=$(cd "$2" && pwd)
cd "$checkout"
prior=verification/atlas-591/20261213-canvas-authored
fixture=verification/atlas-591/20261213-canvas-reflow/paint.mjs
if [[ ! -f "$fixture" ]]; then mkdir -p "$(dirname "$fixture")"; cp "$here/paint.mjs" "$fixture"; fi
sha256sum -c "$prior/BASE.sha256"
python3 "$prior/ordered-variant.py" "$checkout" "$out/guard"
(cd "$out/guard"; patch -p0 <"$checkout/$prior/marker-guard.patch")
python3 "$here/make-reflow.py" "$out/guard" "$out/wrapped"
export ATLAS_SINGLE_TEXT=1 ATLAS_NATIVE_CASE=punct ATLAS_CANVAS_SUPPRESS=1 ATLAS_ANCHOR=top,bottom,left,right
ff=${FIREFOX_EXECUTABLE:?Set a compatible Playwright Firefox executable}
unset FIREFOX_EXECUTABLE
run() {
 local n=$1; shift; mkdir -p "$out/$n"
 env "$@" ATLAS_LABEL_EVIDENCE_DIR="$out/$n" node "$fixture" >"$out/$n/receipt.json" 2>"$out/$n/network.json"
}
for pre in '' ff; do
 if [[ $pre == ff ]]; then export FIREFOX_EXECUTABLE="$ff"; fi
 run "${pre}base-center" ATLAS_CANVAS_OVERRIDE="$out/guard"
 run "${pre}center" ATLAS_CANVAS_OVERRIDE="$out/wrapped"
 run "${pre}base-edge" ATLAS_CANVAS_EDGE=1 ATLAS_CANVAS_OVERRIDE="$out/guard"
 run "${pre}edge" ATLAS_CANVAS_EDGE=1 ATLAS_CANVAS_OVERRIDE="$out/wrapped"
 run "${pre}base-right" ATLAS_CANVAS_X=725 ATLAS_CANVAS_OVERRIDE="$out/guard"
 run "${pre}right" ATLAS_CANVAS_X=725 ATLAS_CANVAS_OVERRIDE="$out/wrapped"
done
unset FIREFOX_EXECUTABLE
run near ATLAS_CANVAS_X=34 ATLAS_CANVAS_OVERRIDE="$out/wrapped"
python3 "$here/pack.py" "$out" "$out/crops"
python3 "$here/measure.py" "$out/crops"
