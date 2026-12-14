#!/bin/bash
set -euo pipefail
cd "$(dirname "$(realpath "$0")")"
export TMPDIR="$PWD/tmp" HOME="$PWD/home" XDG_CONFIG_HOME="$PWD/config" XDG_CACHE_HOME="$PWD/cache" XDG_RUNTIME_DIR="$PWD/run"
for engine in chromium firefox; do
 exe=$1; if [[ "$engine" == firefox ]]; then exe=$2; fi
 for arm in exact membership; do
   ATLAS_PROFILE_FORM=mobile ATLAS_PROFILE_REPS=1 ATLAS_DENSITY=768 ATLAS_ENGINE="$engine" ATLAS_EXECUTABLE="$exe" ATLAS_LEAN=1 ATLAS_SPLIT=0 ATLAS_PROFILE_BUNDLE="$arm.js" node scripts/phase-rgba-mix-fixture.mjs > "$engine-768-$arm-mix.json" 2>"$engine-768-$arm-mix.err"
   printf 'mixed %s %s\n' "$engine" "$arm"
 done
done
