#!/usr/bin/env bash
set -eu
r="$(cd "$(dirname "$0")" && pwd)"
cd "$r/base"
chrome="${CHROMIUM_EXECUTABLE:?}"
i=0
for arm in blank same-origin same-origin blank same-origin blank blank same-origin; do
 name="$(printf '%02d-%s' "$i" "$arm")"
 env CHROMIUM_EXECUTABLE="$chrome" ATLAS_OUTPUT="$r/$name" ATLAS_TRACE=1 ATLAS_SCALE_FACTOR=1 ATLAS_GATE=1 ATLAS_MODES=webgl ATLAS_COLD_ONLY=1 ATLAS_SCREEN=1 ATLAS_PREP="$arm" timeout 36s node scripts/profile-navigation-present-0640.local.mjs >"$r/$name.log" 2>&1 || echo "exit=$?" >>"$r/$name.log"
 echo "$name"
 i=$((i+1))
done
for mask in blank no-rail no-station; do
 env CHROMIUM_EXECUTABLE="$chrome" ATLAS_OUTPUT="$r/control-$mask" ATLAS_TRACE=1 ATLAS_SCALE_FACTOR=1 ATLAS_GATE=1 ATLAS_MODES=webgl ATLAS_COLD_ONLY=1 ATLAS_SCREEN=1 ATLAS_PREP=blank MASK="$mask" timeout 36s node scripts/profile-navigation-present-0640.local.mjs >"$r/control-$mask.log" 2>&1 || echo "exit=$?" >>"$r/control-$mask.log"
 echo "control-$mask"
done
