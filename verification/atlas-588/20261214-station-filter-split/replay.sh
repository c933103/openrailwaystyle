#!/bin/bash
set -euo pipefail
cd "$(dirname "$(realpath "$0")")"
export TMPDIR="$PWD/tmp" HOME="$PWD/home" XDG_CONFIG_HOME="$PWD/config" XDG_CACHE_HOME="$PWD/cache" XDG_RUNTIME_DIR="$PWD/run"
for engine in chromium firefox; do
  exe=$1; if [[ "$engine" == firefox ]]; then exe=$2; fi
  for density in 768 192; do
    for arm in ${ATLAS_ORDER:-exact split}; do
      flag=0; [[ "$arm" == split ]] && flag=1
      ATLAS_PROFILE_FORM=mobile ATLAS_PROFILE_REPS=1 ATLAS_DENSITY="$density" ATLAS_ENGINE="$engine" ATLAS_EXECUTABLE="$exe" ATLAS_LEAN=1 ATLAS_SPLIT="$flag" ATLAS_PROFILE_BUNDLE="$arm.js" node scripts/phase-rgba-fixture.mjs > "$engine-$density-$arm-${SUFFIX:-a}.json" 2>"$engine-$density-$arm-${SUFFIX:-a}.err"
      printf '%s %s %s\n' "$engine" "$density" "$arm"
    done
  done
done
