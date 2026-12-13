#!/usr/bin/env bash
set -euo pipefail
root=$(cd -- "$(dirname -- "$0")" && pwd)
checkout=$(realpath "${1:?disposable exact main checkout with browser assets built}")
output=$(realpath -m "${2:?fresh output directory}")
: "${CHROMIUM_EXECUTABLE:?supply Chromium 156 headless shell}"
export CHROMIUM_EXECUTABLE
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$checkout"
target=verification/atlas-591/order
mkdir -p "$target" "$output"
cp "$root/"{station-frame-fixture,order-collision-fixture}.mjs "$target/"
cp "$root/patch-bundle.mjs" "$work/"
for v in prior order; do
  src="$root/station-anchor.mjs"
  [[ "$v" == order ]] || src="$root/station-anchor-prior.mjs"
  cp "$src" "$work/station-anchor.mjs"
  node "$work/patch-bundle.mjs" styles/vendor/maplibre-gl-5.24.0-atlas.10.js "$work/$v.js" full
done
run_one(){
 local kind="$1" anchor="$2" place="$3" plain="$4" dst="$output/$1/$2/$3/$4"
 mkdir -p "$dst"
 ATLAS_SINGLE_TEXT="$plain" ATLAS_EXPERIMENTAL_BUNDLE="$work/$kind.js" ATLAS_SECOND_SITE="$place" ATLAS_ANCHOR="$anchor" ATLAS_LABEL_EVIDENCE_DIR="$dst" \
 node "$target/station-frame-fixture.mjs" >"$dst/receipt.json" 2>"$dst/browser.log"
}
run_one prior top 0 0
run_one prior left 0 0
run_one order top 0 0
run_one order left 0 0
run_one order top 0 1
run_one order top 1 0
mkdir -p "$output/collision"
ATLAS_EXPERIMENTAL_BUNDLE="$work/order.js" ATLAS_LABEL_EVIDENCE_DIR="$output/collision" node "$target/order-collision-fixture.mjs" >"$output/collision/receipt.json" 2>"$output/collision/browser.log"
python3 "$root/measure.py" "$output" > "$output/measurements.json"
python3 "$root/check-collision.py" "$output/collision" > "$output/collision/measurements.json"
