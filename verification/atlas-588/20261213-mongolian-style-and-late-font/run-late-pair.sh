#!/usr/bin/env bash
set -euo pipefail
here="$(cd -- "$(dirname -- "$0")" && pwd)"
checkout="${1:?provide a disposable checkout}"
output="${2:?provide the prior cycles output directory}"
output="$(cd "$output" && pwd)"
cd "$checkout"
: "${CHROMIUM_EXECUTABLE:?set CHROMIUM_EXECUTABLE to the pinned Chromium executable}"
for arm in before after; do (
 d="$output/late2-$arm"; mkdir -p "$d"
 rc=0
 PW_TEST_SCREENSHOT_NO_FONTS_READY=1 ATLAS_VARIANT=$arm ATLAS_OUTPUT=$d ATLAS_REQUIRE_LABEL=1 ATLAS_FONT_DELAY=11500 ATLAS_COLD_ONLY=1 ATLAS_STYLE_CYCLE=1 ATLAS_MODES=webgl:dense ATLAS_SCREEN=1 timeout 47 node scripts/atlas-0240-late-style-font.local.mjs >"$d/run.log" 2>&1 || rc=$?
 printf '%s\n' "$rc" > "$d/exit"
) & done
wait
python3 "$here/compare-late-font.py" "$output" > "$output/late-summary.json"
