#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$1" && pwd)
mkdir -p "$2"
out=$(cd "$2" && pwd)
cd "$root"
sha256sum -c "$here/BASE.sha256"
export ATLAS_SINGLE_TEXT=1 ATLAS_NATIVE_CASE=punct
fixture=verification/atlas-591/20261213-canvas-authored/paint-canvas.mjs
if [[ ! -f "$fixture" ]]; then
 mkdir -p "$(dirname "$fixture")"
 cp "$here/paint-canvas.mjs" "$fixture"
fi
python3 "$here/ordered-variant.py" "$root" "$out/ordered-src"
cp -r "$out/ordered-src" "$out/untethered-src"
sed -i 's/const nativeReference=stationPoint?layout?.pieces.find(piece=>piece.rotated)?.rect:null;/const nativeReference=null;/' "$out/untethered-src/flat-labels.mjs"
cp -r "$out/ordered-src" "$out/guard-src"
(cd "$out/guard-src"; patch -p0 < "$here/marker-guard.patch")
run() {
 local label=$1; shift
 mkdir -p "$out/$label"
 env "$@" ATLAS_LABEL_EVIDENCE_DIR="$out/$label" node "$fixture" >"$out/$label/receipt.json" 2>"$out/$label/network.json"
}
ff=${FIREFOX_EXECUTABLE:?Set a compatible Playwright Firefox executable}
unset FIREFOX_EXECUTABLE
run station
run control ATLAS_CANVAS_CONTROL=1
run ordered ATLAS_CANVAS_OVERRIDE="$out/ordered-src"
run untethered-run ATLAS_CANVAS_OVERRIDE="$out/untethered-src"
run baseline2 ATLAS_NATIVE_CASE=digits ATLAS_SECOND_SITE=1
run ordered2 ATLAS_NATIVE_CASE=digits ATLAS_SECOND_SITE=1 ATLAS_CANVAS_OVERRIDE="$out/ordered-src"
run edge ATLAS_CANVAS_EDGE=1 ATLAS_CANVAS_OVERRIDE="$out/ordered-src"
run edge-baseline ATLAS_CANVAS_EDGE=1
guard() { run "$@" ATLAS_CANVAS_OVERRIDE="$out/guard-src" ATLAS_CANVAS_SUPPRESS=1; }
guard guard-run ATLAS_ANCHOR=top,bottom,left,right
guard guard-edge ATLAS_ANCHOR=top,bottom,left,right ATLAS_CANVAS_EDGE=1
guard guard-top ATLAS_ANCHOR=top
run ffstation FIREFOX_EXECUTABLE="$ff"
run ffordered FIREFOX_EXECUTABLE="$ff" ATLAS_CANVAS_OVERRIDE="$out/ordered-src"
guard ffguard FIREFOX_EXECUTABLE="$ff" ATLAS_ANCHOR=top,bottom,left,right
guard ffguardedge FIREFOX_EXECUTABLE="$ff" ATLAS_ANCHOR=top,bottom,left,right ATLAS_CANVAS_EDGE=1
python3 "$here"/measure.py "$out"
