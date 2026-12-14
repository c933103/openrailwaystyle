#!/bin/bash
# Run from a disposable checkout with the exact candidate's installed lockfile.
set -euo pipefail
evidence=$(cd "$(dirname "$0")" && pwd)
cp "$evidence/profile.mjs" "$evidence/matched.mjs" scripts/
cp "$evidence/literal-differential.test.mjs" tests/
cp styles/flat-labels.mjs styles/flat-labels-original.mjs
cp styles/vendor/flat-browser.js exact.js
echo 'efcd5928ebb4264588d71b501f72a039ccaaa5d774663d33414416b9641f5257  exact.js' | sha256sum -c -
python "$evidence/instrument.py"
esbuild=./node_modules/.bin/esbuild
"$esbuild" styles/flat-browser.mjs --outfile=trace.js --bundle --format=esm --platform=browser --target=es2022 --minify --legal-comments=eof
python "$evidence/literal-pilot.py"
"$esbuild" styles/flat-browser.mjs --outfile=optimized.js --bundle --format=esm --platform=browser --target=es2022 --minify --legal-comments=eof
node --experimental-vm-modules --test tests/flat-frame.test.mjs tests/flat-labels.test.mjs tests/flat-station-{continuity,label-ownership,world-copy,fallback}.test.mjs tests/flat-vector-frame-retention.test.mjs tests/literal-differential.test.mjs
: "${CHROMIUM_EXECUTABLE:?set this to pinned Chromium headless executable}"
export ATLAS_PROFILE_FORM=mobile ATLAS_PROFILE_REPS=2
for mode in trace exact; do ATLAS_PROFILE_BUNDLE="$mode.js" node scripts/profile.mjs > "$mode-mobile.json"; done
for mode in optimized trace trace optimized exact; do
  dest="$mode-matched-mobile.json"
  [[ -e "$dest" ]] && dest="rev-$dest"
  ATLAS_PROFILE_BUNDLE="$mode.js" node scripts/matched.mjs > "$dest"
done
