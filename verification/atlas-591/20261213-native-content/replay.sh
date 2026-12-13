#!/usr/bin/env bash
set -euo pipefail
evidence=$(cd -- "$(dirname -- "$0")" && pwd)
checkout=$(realpath "${1:?disposable exact main checkout with generated browser assets and dependencies}")
out=$(realpath -m "${2:?fresh output directory}")
: "${CHROMIUM_EXECUTABLE:?supply matching headless Chromium (reference: 156.0.8078.4)}"
export CHROMIUM_EXECUTABLE
mkdir -p "$out"
cd "$checkout"
here=verification/atlas-591/20261213-native-content
mkdir -p "$here"
if [[ "$(realpath "$here")" != "$evidence" ]]; then cp "$evidence"/*.mjs "$evidence"/*.py "$here/"; fi
sha256sum -c "$evidence/MAIN.sha256"
stock=styles/vendor/maplibre-gl-5.24.0-atlas.10.js
node "$here/patch-bundle.mjs" "$stock" "$out/prior.js" full
node "$here/extend-native.mjs" "$out/prior.js" "$out/layout-only.js" layout-only
node "$here/extend-native.mjs" "$out/prior.js" "$out/full.js" full
node "$here/extend-marker.mjs" "$out/full.js" "$out/full-marker.js"
node "$here/keep-companions.mjs" "$out/full.js" "$out/coupled.js"
(cd "$out" && sha256sum -c "$evidence/BUNDLES.sha256")
run() {
  local directory="$out/$1" mode="$2" bundle="$3" author="$4" anchors="${5:-top}" second="${6:-0}" radius="${7:-4}" stroke="${8:-0}"
  [[ "$bundle" == stock ]] && bundle='' || bundle="$out/$bundle.js"
  mkdir -p "$directory"
  ATLAS_NATIVE_CASE="$mode" ATLAS_EXPERIMENTAL_BUNDLE="$bundle" ATLAS_SINGLE_TEXT="$author" ATLAS_ANCHOR="$anchors" ATLAS_SECOND_SITE="$second" ATLAS_MARKER_RADIUS="$radius" ATLAS_MARKER_STROKE="$stroke" ATLAS_LABEL_EVIDENCE_DIR="$directory" timeout 75s node "$here/paint.mjs" > "$directory/receipt.json" 2> "$directory/browser.log"
}
run stock/digits digits stock 0
for mode in punct digits plain mixed; do
  run "prior/$mode" "$mode" prior 0
  run "full/$mode" "$mode" full 0
done
for mode in punct digits; do
  run "layout-only/$mode" "$mode" layout-only 0
  run "authored/prior/$mode" "$mode" prior 1
  run "authored/full/$mode" "$mode" full 1
  run "coupled/$mode/colored" "$mode" coupled 0
  run "coupled/$mode/authored" "$mode" coupled 1
  python3 "$here/compare-authored.py" "$out/prior/$mode" "$out/authored/prior/$mode" drift > "$out/authored/prior/$mode/ink.json"
  python3 "$here/compare-authored.py" "$out/full/$mode" "$out/authored/full/$mode" fixed > "$out/authored/full/$mode/ink.json"
  python3 "$here/compare-authored.py" "$out/coupled/$mode/colored" "$out/coupled/$mode/authored" > "$out/coupled/$mode/authored/ink.json"
done
run left/colored punct full 0 left 1
run left/authored punct full 1 left 1
for bundle in full full-marker; do
  run "guard/$bundle/colored" punct "$bundle" 0 left,top 1 6 1
  run "guard/$bundle/authored" punct "$bundle" 1 left,top 1 6 1
done
python3 "$here/compare-authored.py" "$out/guard/full-marker/colored" "$out/guard/full-marker/authored" > "$out/guard/full-marker/authored/ink.json"
python3 "$here/results.py" "$out" > "$out/summary.json"
