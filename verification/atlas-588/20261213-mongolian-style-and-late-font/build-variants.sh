#!/usr/bin/env bash
set -euo pipefail
here="$(cd -- "$(dirname -- "$0")" && pwd)"
cd "${1:?safe scratch checkout required}"
test -s styles/glyph-fallback.mjs
orig="$(mktemp)"
cp styles/glyph-fallback.mjs "$orig"
trap 'cp "$orig" styles/glyph-fallback.mjs; rm "$orig"' EXIT
for arm in before after; do
  cp "$orig" styles/glyph-fallback.mjs
  if [ "$arm" = after ]; then patch --batch -p1 < "$here/glyph.patch"; fi
  python3 "$here/instrument.py"
  ./node_modules/.bin/esbuild styles/tile-labels.mjs --bundle --format=esm --platform=browser --target=es2022 --minify '--define:__ATLAS_BUILD_INFO__={"version":"20261212-canvas-station-script-2","commit":"791e42819759bd9a99d35e5b1b27a492ba202f03","sourceUrl":""}' --outfile="styles/vendor/tile-labels-$arm.js"
done
cp "$here"/atlas-0240-*.local.mjs scripts/
