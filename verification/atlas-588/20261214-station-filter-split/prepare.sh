#!/bin/bash
set -euo pipefail
out=$(realpath -m "${1:?fresh directory}")
prior=$(realpath "${2:?prepared exact preview from constant-hoist evidence}")
evidence=$(dirname "$(realpath "$0")")
mkdir "$out"; cp -a "$prior/styles" "$prior/scripts" "$out"
ln -s "$(realpath "$prior/node_modules")" "$out/node_modules"
ln -s "$(realpath "$prior/tests")" "$out/tests"
cp "$evidence"/{split.py,fixture.py,membership.py,mix.py,contract.mjs,membership-fixture.mjs,replay.sh,replay-mix.sh,summarize.mjs} "$out"
cd "$out"; mkdir tmp home config cache run; chmod 700 run
cp styles/flat-labels-baseline.mjs styles/flat-labels.mjs
printf '%s\n' 330f16948856bbf245571aacb815074833b3c4b4 f36974c72c26215b80f7ee7618551264799a99da > expected-blobs
git hash-object styles/flat-labels.mjs styles/flat-frame.mjs | diff - expected-blobs
compile(){ node_modules/.bin/esbuild styles/flat-browser.mjs --bundle --minify --platform=browser --target=es2022 --format=esm --legal-comments=eof --outfile="$1"; }
compile exact.js
python3 split.py; python3 fixture.py; compile split.js
cp styles/flat-labels-baseline.mjs styles/flat-labels.mjs
python3 membership.py; compile membership.js; python3 mix.py
sha256sum -c <<'SUM'
efcd5928ebb4264588d71b501f72a039ccaaa5d774663d33414416b9641f5257  exact.js
0c2080a0ef38e2ff4d80a82d343e862b01514cc509106b953f3045d81cc91098  split.js
e5e84e8794b36da2ec9e160c986273b5826aa8a8713e66a19a4b7c98ce2320c2  membership.js
SUM
node contract.mjs > membership-contract.json
node membership-fixture.mjs > membership-fixture.json
