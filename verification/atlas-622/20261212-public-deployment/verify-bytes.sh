#!/bin/bash
set -eu
D=$1; R=$2; cd "$D"
git -C "$R" write-tree | grep -Fx 'c718628166dd2577a4c4ac15cec3c7b1e5adb124'
files=(index.html app.mjs flat-frame.mjs flat-mount.mjs flat-style.mjs map-model.mjs station-fallback.mjs station-world.mjs world.style.json sw.js)
for f in "${files[@]}"; do 
  (
  q=; case "$f" in *.mjs|*.json) q='?v=20261212-station-density-1';; esac
  route=$f; test "$f" != index.html || route=''
  curl -fsSL --max-time 18 "https://10671435.xyz/${route}${q}" -o "public-shell/$f"
  a=$(sha256sum "public-shell/$f"|cut -d' ' -f1)
  b=$(sha256sum "$R/styles/$f"|cut -d' ' -f1)
  printf '%s %s %s %s\n' "$f" "$a" "$b" "$(test "$a" = "$b" && echo exact || echo different)"
  ) &
done
wait
