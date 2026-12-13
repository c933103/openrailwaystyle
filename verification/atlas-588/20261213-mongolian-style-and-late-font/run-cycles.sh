#!/usr/bin/env bash
set -euo pipefail
here="$(cd -- "$(dirname -- "$0")" && pwd)"
checkout="${1:?provide a disposable checkout}"
output="${2:?provide a scratch output directory}"
mkdir -p "$output"; output="$(cd "$output" && pwd)"
cd "$checkout"
: "${CHROMIUM_EXECUTABLE:?set CHROMIUM_EXECUTABLE to the pinned Chromium executable}"
export CHROMIUM_EXECUTABLE ATLAS_STYLE_CYCLE=1 ATLAS_COLD_ONLY=1 ATLAS_SCREEN=1
idx=0
for spec in before:dense after:dense after:dense before:dense before:sparse after:sparse after:sparse before:sparse before:control before:delay after:delay; do
 mode=${spec#*:}; arm=${spec%:*}; idx=$((idx+1))
 d="$output/rep-${idx}-${arm}-${mode}"; mkdir -p "$d"
 export ATLAS_VARIANT=$arm ATLAS_OUTPUT=$d ATLAS_REQUIRE_LABEL=1
 unset ATLAS_LABEL_OFF ATLAS_FONT_DELAY
 if [[ "$mode" == control ]]; then mode=dense; export ATLAS_LABEL_OFF=1; unset ATLAS_REQUIRE_LABEL; fi
 if [[ "$mode" == delay ]]; then mode=dense; export ATLAS_FONT_DELAY=450; fi
 export ATLAS_MODES=webgl:$mode
 timeout 36 node scripts/atlas-0240-style-font.local.mjs >"$d/run.log" 2>&1
done
python3 "$here/compare-style-cycles.py" "$output" > "$output/summary.json"
