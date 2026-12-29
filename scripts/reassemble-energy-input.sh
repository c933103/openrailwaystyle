#!/usr/bin/env bash
# Run from the isolated candidate job. Only use the producing assembly's
# index, immutable region names and file hashes. A missing asset is fatal.
set -euo pipefail
[[ "$INDEX_SHA" =~ ^[0-9a-f]{64}$ && "$FILE_SHA" =~ ^[0-9a-f]{64}$ ]] || {
  echo 'Missing or invalid source hashes' >&2
  exit 1
}
printf '%s  source/index.json\n' "$INDEX_SHA" | sha256sum --check
mkdir regions
node --input-type=module <<'JS' > region-list.txt
import {readFileSync} from 'node:fs';
const index = JSON.parse(readFileSync('source/index.json','utf8'));
const regions = Object.entries(index.regions);
if (!regions.length) throw Error('No region inputs');
const seen = new Set();
for (const [name, {asset, sha256}] of regions) {
  if (typeof asset !== 'string' || !/^region-[a-z0-9_-]+\.osm\.pbf$/.test(asset) || seen.has(asset) ||
      typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw Error('Invalid region receipt for ' + name);
  }
  seen.add(asset);
  console.log(sha256, asset);
}
JS
while read -r digest asset; do
  gh release download osm-extract --pattern "$asset" --dir regions
  printf '%s  regions/%s\n' "$digest" "$asset" | sha256sum --check --quiet
done < region-list.txt
unset GH_TOKEN
node scripts/assemble-extracts.mjs source/index.json regions assembled.osm.pbf
printf '%s  assembled.osm.pbf\n' "$FILE_SHA" | sha256sum --check
