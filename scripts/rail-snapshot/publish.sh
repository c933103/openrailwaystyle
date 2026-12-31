#!/usr/bin/env bash
# A fast-forward only. Keep earlier archives addressable for already-open maps.
# A single ref update exposes both the verified data and the new pointer.
set -euo pipefail
source_dir=$(realpath "${1:?Missing snapshot directory}")
node scripts/rail-snapshot/verify.mjs "$source_dir"
branch=refs/heads/rail-snapshot-data
parents=()
status=0
git ls-remote --exit-code --heads origin "$branch" >/dev/null || status=$?
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
if [[ $status == 0 ]]; then
  git fetch --quiet --no-tags --depth=1 --filter=blob:none origin "$branch"
  base=$(git rev-parse FETCH_HEAD)
  git show "$base:current.json" > "$work/before.json"
  if node --input-type=module - "$work/before.json" "$source_dir/manifest.json" <<'JS'
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
const [{revision,...old},next]=process.argv.slice(2).map(f=>JSON.parse(readFileSync(f)));
if(!/^[0-9a-f]{40}$/.test(revision)||!old.source||!next.source||old.source.split('-')[0]>next.source.split('-')[0])
  throw Error('Refusing stale or unrecognized rail snapshot');
if(!isDeepStrictEqual(old,next))process.exitCode=2;
JS
  then
    echo "Current rail snapshot already published"
    exit 0
  else
    status=$?
    [[ $status == 2 ]] || exit "$status"
  fi
  parents=(-p "$base")
elif [[ $status != 2 ]]; then
  exit "$status"
fi
export GIT_INDEX_FILE="$work/index" GIT_DIR="$(git rev-parse --absolute-git-dir)" GIT_WORK_TREE="$source_dir"
cd "$source_dir"
git read-tree --empty
git add -f -- README.md counts.json manifest.json provenance.json objects
archive=$(git commit-tree "$(git write-tree)" "${parents[@]}" -m "Atlas worldwide railway tiles from verified OSM extracts")
node --input-type=module - "$archive" <<'JS'
import {readFileSync,writeFileSync} from 'node:fs';
const release=JSON.parse(readFileSync('manifest.json'));
writeFileSync('current.json',JSON.stringify({...release,revision:process.argv[2]})+'\n');
JS
git add -f -- current.json
pointer=$(git commit-tree "$(git write-tree)" -p "$archive" -m "Activate verified Atlas railway snapshot $archive")
git push origin "$pointer:$branch"
test "$(git ls-remote --heads origin "$branch" | cut -f1)" = "$pointer"
printf 'Published Atlas rail data %s at %s\n' "$archive" "$pointer"
