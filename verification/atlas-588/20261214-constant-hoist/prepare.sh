#!/usr/bin/env bash
set -euo pipefail
# Run from the evidence folder, after preparing a pinned parent preview as
# described in ../20261214-canvas-style-reuse and its referenced setup.
evidence=$PWD
destination=$(realpath -m "${1:?new output dir}")
preview=$(realpath "${2:?previous exact prepared preview with package and local assets}")
exact=$(realpath "${3:?pinned draft source tree 2ce86c4}")
mkdir "$destination"
cp -a "$preview/styles" "$preview/scripts" "$destination"
cp "$exact"/styles/{flat-labels.mjs,flat-frame.mjs} "$destination/styles"
cp "$evidence"/{mutate.py,contract.mjs,summarize.mjs,replay.sh} "$destination"
cp "$evidence/phase-rgba-fixture.mjs" "$destination/scripts"
ln -s "$(realpath "$preview/node_modules")" "$destination/node_modules"
ln -s "$(realpath "$exact/tests")" "$destination/tests"
cd "$destination"
mkdir tmp home config cache run
chmod 700 run
cp styles/flat-labels.mjs styles/flat-labels-baseline.mjs
compile(){ node_modules/.bin/esbuild styles/flat-browser.mjs --bundle --minify --platform=browser --target=es2022 --format=esm --legal-comments=eof --outfile="$1"; }
compile exact.js
printf '%s\n' 'efcd5928ebb4264588d71b501f72a039ccaaa5d774663d33414416b9641f5257  exact.js' | sha256sum -c -
python3 mutate.py
compile hoist.js
printf '%s\n' 'f9fa9924c80f2c8ae6f69886b24dfc140fa06b0f7e9843ffa444b112192a43ff  hoist.js' | sha256sum -c -
node contract.mjs > contract.json
