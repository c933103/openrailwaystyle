#!/usr/bin/env bash
set -euo pipefail
root=$(cd -- "$(dirname -- "$0")" && pwd)
checkout=$(realpath "${1:?supply disposable exact-main checkout with stock browser assets built}")
output=$(realpath -m "${2:?supply output directory}")
: "${CHROMIUM_EXECUTABLE:?supply pinned Chromium 156 headless shell}"
export CHROMIUM_EXECUTABLE
cd "$checkout"
mkdir -p verification/atlas-591/frame "$output/bundles"
cp "$root/"{station-frame-fixture,collision-frame-fixture}.mjs verification/atlas-591/frame/
bundle=styles/vendor/maplibre-gl-5.24.0-atlas.10.js
for a in full shape-only basis-only; do
  node "$root/patch-bundle.mjs" "$bundle" "$output/bundles/$a.js" "$a"
done
matrix(){
  local name=$1 anchor=$2 bundle_arm=$3 second=$4 nonstation=$5 dst="$output/$1/$2"
  local bundle=''
  if [[ "$bundle_arm" != stock ]]; then bundle="$output/bundles/$bundle_arm.js"; fi
  mkdir -p "$dst"/{plain,colored}
  for tint in colored plain; do
    if [[ "$nonstation" = 1 && "$tint" = plain ]]; then continue; fi
    local plain=0; [[ "$tint" = plain ]] && plain=1
    ATLAS_ANCHOR="$anchor" ATLAS_EXPERIMENTAL_BUNDLE="$bundle" ATLAS_SECOND_SITE="$second" ATLAS_NONSTATION="$nonstation" \
      ATLAS_SINGLE_TEXT="$plain" ATLAS_LABEL_EVIDENCE_DIR="$dst/$tint" node verification/atlas-591/frame/station-frame-fixture.mjs >"$dst/$tint.json" 2>"$dst/$tint.log"
  done
  if [[ "$nonstation" = 1 ]]; then return; fi
  local expected=drift
  if [[ "$bundle_arm" = full || ( "$bundle_arm" = shape-only && "$anchor" = top ) ]]; then expected=fixed; fi
  python3 "$root/compare.py" "$dst" "$expected" > "$dst/results.json"
}
matrix stock top stock 0 0
matrix stock left stock 0 0
matrix basis top basis-only 0 0
matrix shape top shape-only 0 0
matrix shape left shape-only 0 0
matrix full top full 0 0
matrix full left full 0 0
matrix second-stock top stock 1 0
matrix second-full top full 1 0
matrix nonstation-stock top stock 0 1
matrix nonstation-full top full 0 1
cmp "$output"/nonstation-{stock,full}/top/colored.json
for i in {0..5}; do cmp "$output"/nonstation-{stock,full}/top/colored/station-$i.png; done
mkdir -p "$output/collision"
ATLAS_EXPERIMENTAL_BUNDLE="$output/bundles/full.js" ATLAS_LABEL_EVIDENCE_DIR="$output/collision" \
  node verification/atlas-591/frame/collision-frame-fixture.mjs > "$output/collision/rows.json" 2>"$output/collision/browser.log"
python3 "$root/collision-compare.py" "$output/collision" > "$output/collision/summary.json"
