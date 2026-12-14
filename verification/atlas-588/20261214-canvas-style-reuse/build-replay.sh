#!/usr/bin/env bash
set -euo pipefail
# Run from the evidence directory, passing a fresh output directory, an
# exact #635 source checkout/staged site, and the two browser executables.
root=$PWD
dest=$(realpath -m "${1:?output directory}")
src=$(realpath "${2:?exact source with built style and local assets}")
chrome=$(realpath "${3:?Chromium 156 executable}")
fox=$(realpath "${4:?Firefox 157 executable}")
mkdir "$dest"
cp -a "$src/styles" "$src/scripts" "$dest"
ln -s "$(realpath "$src/node_modules")" "$dest/node_modules"
cp "$root"/{contract.mjs,summarize.mjs,phase-rgba-fixture.mjs} "$dest"
cp "$root"/phase-rgba-fixture.mjs "$dest/scripts"
cd "$dest"
mkdir tmp home config cache run; chmod 700 run
export TMPDIR="$dest/tmp" HOME="$dest/home" XDG_CONFIG_HOME="$dest/config" XDG_CACHE_HOME="$dest/cache" XDG_RUNTIME_DIR="$dest/run"
compile(){ node_modules/.bin/esbuild styles/flat-browser.mjs --bundle --minify --platform=browser --target=es2022 --format=esm --legal-comments=eof --outfile="$1"; }
compile exact.js
printf '%s\n' 'efcd5928ebb4264588d71b501f72a039ccaaa5d774663d33414416b9641f5257  exact.js' | sha256sum -c -
python3 "$root/mutate.py"
compile memo.js
node contract.mjs > contract.json
for engine in chromium firefox; do
  exe=$chrome; if [ "$engine" = firefox ]; then exe=$fox; fi
  for density in 768 192; do
    for control in exact-a memo-a memo-b exact-b; do
      ATLAS_PROFILE_FORM=mobile ATLAS_PROFILE_REPS=1 ATLAS_DENSITY="$density" ATLAS_ENGINE="$engine" ATLAS_EXECUTABLE="$exe" ATLAS_LEAN=1 ATLAS_PROFILE_BUNDLE="${control%%-*}.js" \
        node scripts/phase-rgba-fixture.mjs > "$engine-$density-$control.json"
    done
  done
done
node summarize.mjs > result.json
