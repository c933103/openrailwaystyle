#!/usr/bin/env bash
set -euo pipefail
root=$(cd -- "$(dirname -- "$0")" && pwd)
checkout=$(realpath "${1:?disposable exact main checkout with browser assets built}")
output=$(realpath -m "${2:?fresh output directory}")
: "${CHROMIUM_EXECUTABLE:?supply Chromium 156 headless shell}"
export CHROMIUM_EXECUTABLE
mkdir -p "$output"
cd "$checkout"
target=verification/atlas-591/order
mkdir -p "$target"
cp "$root"/footprint*-fixture.mjs "$target/"
stock=styles/vendor/maplibre-gl-5.24.0-atlas.10.js
node "$root/patch-bundle.mjs" "$stock" "$output/order.js" full
node "$root/extend-placement.mjs" "$output/order.js" "$output/guard-correct.js"
node "$root/patch-box-base.mjs" "$stock" "$output/boxes-base.js" full
node "$root/extend-glyph-placement.mjs" "$output/boxes-base.js" "$output/guard-glyphs.js"
run(){
  local group="$1" mode="$2" bundle="$3" anchors="$4" alt="$5" plain="$6" radius="$7" stroke="$8" blocker="${9:-0}"
  local fixture=footprint-fixture dest="$output/$group/$mode"
  [[ "$blocker" == 0 ]] || fixture=footprint-blockers-fixture
  mkdir -p "$dest"
  ATLAS_SINGLE_TEXT="$plain" ATLAS_MARKER_RADIUS="$radius" ATLAS_MARKER_STROKE="$stroke" ATLAS_BLOCKERS="$blocker" ATLAS_MOTION="${ATLAS_MOTION:-0}" \
  ATLAS_EXPERIMENTAL_BUNDLE="$output/$bundle.js" ATLAS_SECOND_SITE="$alt" ATLAS_ANCHOR="$anchors" ATLAS_BLOCKER_DISTANCE="${ATLAS_BLOCKER_DISTANCE:-inner}" ATLAS_LABEL_EVIDENCE_DIR="$dest" \
  node "$target/$fixture.mjs" >"$dest/receipt.json" 2>"$dest/browser.log"
}
run results prior order left,top 0 0 4 0
run results prior-other order left,bottom 1 0 6 1
run results absent-old order left,top 0 0 0 0
for combo in result-correct:guard-correct result-glyphs:guard-glyphs; do
  out=${combo%:*}; bundle=${combo#*:}
  run "$out" normal "$bundle" left,top 0 0 4 0
  run "$out" other "$bundle" left,bottom 1 0 6 1
  run "$out" only "$bundle" left 0 0 4 0
  run "$out" absent "$bundle" left,top 0 0 0 0
  run "$out" plain "$bundle" left,top 0 1 4 0
done
run blockers before order top,bottom,left,right 0 0 4 0 1
run blockers envelope guard-correct top,bottom,left,right 0 0 4 0 1
run blockers glyphs guard-glyphs top,bottom,left,right 0 0 4 0 1
export ATLAS_BLOCKER_DISTANCE=outer
run blockers-offset before order top,bottom,left,right 0 0 4 0 1
run blockers-offset envelope guard-correct top,bottom,left,right 0 0 4 0 1
run blockers-offset glyphs guard-glyphs top,bottom,left,right 0 0 4 0 1
python3 "$root/pack-evidence.py" "$output" "$output/evidence"
export ATLAS_MOTION=1
run motion before order left,top 0 0 4 0
run motion envelope guard-correct left,top 0 0 4 0
python3 "$root/pack-motion.py" "$output" "$output/evidence"
