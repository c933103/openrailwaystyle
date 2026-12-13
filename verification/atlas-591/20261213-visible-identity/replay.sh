#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
app="$(realpath "${1:?exact main source with local npm build}")"
dest="$(realpath -m "${2:?empty output path}")"
: "${CHROMIUM_EXECUTABLE:?bound Chromium 156 headless binary}"
export CHROMIUM_EXECUTABLE
mkdir -p "$dest"
cd "$app"
location=verification/atlas-591/identity-proof
mkdir -p "$location"
cp "$here/identity-fixture.mjs" "$location/"
node "$here/identity-patch.mjs" styles/vendor/maplibre-gl-5.24.0-atlas.10.js "$dest/candidate.js"
for kind in stock candidate; do
 for source in geojson vector seam; do
  bundle=; vector=0; seam=0
  [[ "$kind" != candidate ]] || bundle="$dest/candidate.js"
  [[ "$source" == geojson ]] || vector=1
  [[ "$source" != seam ]] || seam=1
  ATLAS_ID_RESULTS="$dest/$source-$kind" ATLAS_ID_BUNDLE="$bundle" ATLAS_ID_VECTOR="$vector" ATLAS_ID_SEAM="$seam" \
    timeout 70s node "$location/identity-fixture.mjs"
 done
done
python3 "$here/measure.py" "$dest" > "$dest/pixels.json"
