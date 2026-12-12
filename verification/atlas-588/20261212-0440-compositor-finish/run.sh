#!/usr/bin/env bash
set -eu
r="$(cd "$(dirname "$0")" && pwd)"
cd "$r/base"
chrome=${CHROMIUM_EXECUTABLE:?set Chromium binary path}
i=0
for omit in 0 1 1 0 1 0 0 1; do
  prefix="$(printf '%02d-screenshot-omit-%s' "$i" "$omit")"
  mkdir -p "$r/$prefix"
  env CHROMIUM_EXECUTABLE="$chrome" ATLAS_OUTPUT="$r/$prefix" ATLAS_TRACE=1 ATLAS_NO_TRACE_SCREEN="$omit" ATLAS_GATE=1 ATLAS_MODES=webgl ATLAS_COLD_ONLY=1 ATLAS_SCREEN=1 timeout 35s node scripts/profile-capture-overhead.mjs >"$r/$prefix/run.log" 2>&1
  i=$((i+1))
done
