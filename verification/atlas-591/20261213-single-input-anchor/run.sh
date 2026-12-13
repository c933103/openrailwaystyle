#!/usr/bin/env bash
set -euo pipefail
root=$(cd -- "$(dirname -- "$0")" && pwd)
checkout=$(realpath "${1:?pass disposable checkout with reviewed browser assets built}")
output=$(realpath -m "${2:?pass output path}")
: "${CHROMIUM_EXECUTABLE:?set the Chromium 156 headless shell}"
path=verification/atlas-591/one-text
cd "$checkout"
mkdir -p "$path"
cp "$root/single-text-fixture.mjs" "$path/"
for anchor in top left; do
  dst="$output/$anchor"
  mkdir -p "$dst"/{plain,colored}
  for arm in colored plain; do
    n=0; test "$arm" = plain && n=1
    ATLAS_ANCHOR="$anchor" ATLAS_SINGLE_TEXT=$n ATLAS_LABEL_EVIDENCE_DIR="$dst/$arm" node "$path/single-text-fixture.mjs" > "$dst/$arm.json" 2> "$dst/$arm.log"
  done
  python3 "$root/compare.py" "$dst" > "$dst/results.json"
done
