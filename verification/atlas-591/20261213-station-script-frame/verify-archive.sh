#!/usr/bin/env bash
set -euo pipefail
here=$(cd -- "$(dirname -- "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cat "$here"/raw.part-* >"$tmp/raw.tar.xz"
(cd "$tmp"; sha256sum -c "$here/SHA256SUMS"; tar -xJf raw.tar.xz)
for d in stock/top stock/left basis/top shape/left second-stock/top full/top full/left shape/top second-full/top; do
    case "$d" in full/*|shape/top|second-full/*) expected=fixed;; *) expected=drift;; esac
    key=${d//\//-}
    python3 "$here/compare.py" "$tmp/$d" "$expected" | cmp - "$here/summary/$key.json"
done
if python3 "$here/compare.py" "$tmp/stock/top" fixed >"$tmp/negative.out" 2>"$tmp/negative.err"; then exit 1; fi
grep -q 'AssertionError: traditional origin drifted' "$tmp/negative.err"
python3 "$here/collision-compare.py" "$tmp/collision" | cmp - "$here/summary/collision.json"
cmp "$tmp"/nonstation-{stock,full}/top/colored.json
for i in {0..5}; do cmp "$tmp"/nonstation-{stock,full}/top/colored/station-$i.ppm; done
python3 - "$tmp" <<'PY'
import hashlib
from pathlib import Path
import sys
import numpy as np
from PIL import Image
root=Path(sys.argv[1])
lines=(root/'pixel-sha256.txt').read_text().splitlines()
assert len(lines)==123
for line in lines:
    sha, name=line.split('  ')
    assert hashlib.sha256(Image.open(root/name).tobytes()).hexdigest()==sha
for key in ('full/top','full/left','second-full/top'):
    captures=[root/key/'colored'/f'station-{i}.ppm' for i in range(5)]
    masks=[((np.asarray(Image.open(p),dtype=np.int32)-[39,255,122])**2).sum(axis=2)<45**2 for p in captures]
    assert masks[0].sum()>100 and all(np.array_equal(masks[0],m) for m in masks[1:])
print('123 decoded captures, nine text summaries, three collision cases, stock failure, three exact-ink invariants and unchanged non-station controls verified')
PY
