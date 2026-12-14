#!/bin/bash
# Run from a disposable checkout of exact #635 with the locked npm deps.
set -euo pipefail
evidence=$(cd "$(dirname "$0")" && pwd)
cp "$evidence/matched.mjs" "$evidence/font-pilot.mjs" scripts/
cp styles/flat-labels.mjs styles/flat-label-predecessor.mjs
cp styles/flat-frame.mjs frame-backup.mjs
cp styles/vendor/flat-browser.js exact.js
echo 'efcd5928ebb4264588d71b501f72a039ccaaa5d774663d33414416b9641f5257  exact.js' | sha256sum -c -
bundle(){ ./node_modules/.bin/esbuild styles/flat-browser.mjs --outfile="$1.js" --bundle --format=esm --platform=browser --target=es2022 --minify --legal-comments=eof; }
python "$evidence/instrument.py"
python "$evidence/split.py"
bundle split
cp styles/flat-label-predecessor.mjs styles/flat-labels.mjs
cp frame-backup.mjs styles/flat-frame.mjs
python "$evidence/grid-pilot.py"
bundle grid
cp styles/flat-labels.mjs styles/flat-label-grid.mjs
node --test tests/{flat-labels,flat-station-label-ownership,flat-station-world-copy,mongolian-line-labels}.test.mjs
cp styles/flat-label-predecessor.mjs styles/flat-labels.mjs
python "$evidence/width-pilot.py"
bundle width
cp styles/flat-labels.mjs styles/flat-label-width.mjs
cp width.js reverse-width.js
cp exact.js reverse-exact.js
: "${CHROMIUM_EXECUTABLE:?set the pinned Chromium executable}"
: "${FIREFOX_EXECUTABLE:?set the pinned Firefox executable}"
export ATLAS_PROFILE_FORM=mobile ATLAS_PROFILE_REPS=2
for mode in split exact width grid reverse-width reverse-exact; do
  ATLAS_PROFILE_BUNDLE="$mode.js" node scripts/matched.mjs > "$mode-matched-mobile.json"
done
python "$evidence/compare.py" > summary.json
for arm in predecessor width grid; do
  ./node_modules/.bin/esbuild "styles/flat-label-$arm.mjs" --outfile="styles/probe-label-$arm.mjs" --bundle --format=esm --platform=browser --target=es2022
done
node scripts/font-pilot.mjs > chromium-controls.json
CHROMIUM_EXECUTABLE="$FIREFOX_EXECUTABLE" ATLAS_METRICS_ENGINE=firefox node scripts/font-pilot.mjs > firefox-controls.json
