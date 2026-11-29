#!/usr/bin/env bash
# Copy only this builder's raw inputs, preserving their producer mtimes.
set -euo pipefail
archive=${1:?raw release archive}
dest=${2:?isolated cache destination}
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
tar --zstd -tf "$archive" > "$scratch/members"
LC_ALL=C grep -E '^\.snapshot-cache\/polar-(dem-(north|south)\.txt|(osm|carto)-(north|south)-[0-9a-f]{8}\.json)$' "$scratch/members" > "$scratch/selected" || test "$?" -eq 1
if [ ! -s "$scratch/selected" ]; then
  printf 'No retained raw polar inputs in the lifecycle archive\n'
  exit 0
fi
if [ -n "$(sort "$scratch/selected" | uniq -d)" ]; then
  echo 'Duplicate polar source name in the lifecycle archive' >&2
  exit 1
fi
mkdir -p "$scratch/unpacked"
tar --zstd --no-recursion -xf "$archive" -C "$scratch/unpacked" --verbatim-files-from -T "$scratch/selected"
while IFS= read -r name; do
  candidate=$scratch/unpacked/$name
  if [ -L "$candidate" ] || [ ! -f "$candidate" ] || [ "$(stat -c %h -- "$candidate")" != 1 ]; then
    echo "Invalid raw polar member: $name" >&2
    exit 1
  fi
done < "$scratch/selected"
mkdir -p -- "$dest"
while IFS= read -r name; do
  cp -p -u -- "$scratch/unpacked/$name" "$dest/"
done < "$scratch/selected"
printf 'Merged %s retained raw polar inputs without replacing newer files\n' "$(wc -l < "$scratch/selected")"
