#!/usr/bin/env bash
# Run one local Atlas Playwright test in a disposable writable Firefox setup.
# Invoke from an Atlas checkout with the project's dependencies/assets prepared.
set -euo pipefail
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
mkdir -m 700 "$root/config" "$root/cache"
XDG_CONFIG_HOME="$root/config" XDG_CACHE_HOME="$root/cache" node "$@"
