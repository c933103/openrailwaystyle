set -euo pipefail
cd "$(dirname "$(realpath "$0")")"
export TMPDIR="$PWD/tmp" HOME="$PWD/home" XDG_CONFIG_HOME="$PWD/config" XDG_CACHE_HOME="$PWD/cache" XDG_RUNTIME_DIR="$PWD/run"
for engine in chromium firefox; do
  exe=$1; if [ "$engine" = firefox ]; then exe=$2; fi
  for density in 768 192; do
    for control in ${ATLAS_ORDER:-exact-a hoist-a}; do
      ATLAS_PROFILE_FORM=mobile ATLAS_PROFILE_REPS=1 ATLAS_DENSITY="$density" ATLAS_ENGINE="$engine" ATLAS_EXECUTABLE="$exe" ATLAS_LEAN=1 ATLAS_PROFILE_BUNDLE="${control%%-*}.js" \
        node scripts/phase-rgba-fixture.mjs > "$engine-$density-$control.json" 2>"$engine-$density-$control.err"
    done
  done
done
