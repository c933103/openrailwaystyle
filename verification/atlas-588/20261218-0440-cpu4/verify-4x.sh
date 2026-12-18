#!/usr/bin/env bash
set -euo pipefail
: "${CHROMIUM_BIN:?Point to Chromium Headless Shell 156.0.8078.4}"
# Run here with the recovered Dec 17 harness, npm dependencies, and exact fixture.
sha256sum -c <<'SHA'
011de0149ef80082268002c93b7ea5cec895b547e7b6a601ae29c1cdb188a799  check.js
4364792a04cb04415a103a4103414f47283a220182a78d7ffd3558787aa57c3f  views.json.gz
fbf4acbd91fd3dede909c9aa6b1fd03f590b8484fdebbf986917a45057205b92  run.cjs
5b9087c501ac3c75cdd5402be1719435e93fbe2b9fb5ce4d66866a953f422c50  compare.py
SHA
export REPLAY=1 THROTTLE=1 ARM=stock BUNDLE="$PWD/check.js"
out=$(mktemp -d)
arms=(stock-1 skip-1 skip-2 stock-2 stock-3 skip-3)
for label in "${arms[@]}"; do
  case "$label" in
    stock-*) params=(CHUNK=0 RATIO=0 SKIP=0);;
    *) params=(CHUNK=1 RATIO=1 SKIP=1);;
  esac
  timeout 130s env "${params[@]}" node run.cjs "$CHROMIUM_BIN" >"$out/$label.json"
done
python3 - "$PWD/compare.py" "$out" "${arms[@]}" <<'PY'
from pathlib import Path
import subprocess,sys
_, compare, out, *arms=sys.argv
with (Path(out)/'comparison.json').open('w') as result:
    subprocess.run([sys.executable,compare,*arms],cwd=out,stdout=result,check=True)
PY
printf '%s\n' "$out"
