#!/bin/bash
set -u
r="$(cd "$(dirname "$0")" && pwd)"
cd "$r/base"
chrome="${CHROMIUM_EXECUTABLE:?Set CHROMIUM_EXECUTABLE to the exact Chromium Headless Shell}"
mkdir -p "$r/backing"; cp "$r/score-original.py" "$r/backing/"; cp "$r/compare.py" "$r/backing/"
i=0
for scale in 2 1 1 2 1 2 2 1; do
 name="$(printf '%02d-screenshot-omit-backing%s' "$i" "$scale")"
 mkdir -p "$r/backing/$name"
 env CHROMIUM_EXECUTABLE="$chrome" ATLAS_OUTPUT="$r/backing/$name" ATLAS_TRACE=1 ATLAS_NO_TRACE_SCREEN=1 ATLAS_SCALE_FACTOR=2 ATLAS_BACKING_RATIO="$scale" ATLAS_GATE=1 ATLAS_MODES=webgl ATLAS_COLD_ONLY=1 ATLAS_SCREEN=1 timeout 35s node scripts/profile-backing-ratio.mjs >"$r/backing/$name/run.log" 2>&1
 echo "$name $?"
 ((i+=1))
done
