#!/usr/bin/env bash
set -u
r="$(cd "$(dirname "$0")" && pwd)"
cd "$r/base"
chrome="${CHROMIUM_EXECUTABLE:?Set CHROMIUM_EXECUTABLE to the exact Chromium Headless Shell}"
i=0
for scale in 1 2 2 1 2 1 1 2; do
  prefix="$(printf '%02d-screenshot-omit-dpr%s' "$i" "$scale")"
  mkdir -p "$r/$prefix"
  env CHROMIUM_EXECUTABLE="$chrome" ATLAS_OUTPUT="$r/$prefix" ATLAS_TRACE=1 ATLAS_NO_TRACE_SCREEN=1 ATLAS_SCALE_FACTOR="$scale" ATLAS_GATE=1 ATLAS_MODES=webgl ATLAS_COLD_ONLY=1 ATLAS_SCREEN=1 timeout 35s node scripts/profile-capture-overhead.mjs >"$r/$prefix/run.log" 2>&1
  echo "$prefix $?"
  i=$((i+1))
done
