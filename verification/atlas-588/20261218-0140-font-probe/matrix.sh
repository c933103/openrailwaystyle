#!/usr/bin/env bash
set -euo pipefail
while read -r name lang fonts engine config locale korean; do
  LANG_CASE=$lang FONTS=$fonts KOREAN=$korean node run.cjs "$engine" "$config" "$locale" > "$name.json"
done <<'CASES'
ja-stub-normal ja normal firefox legacy ja-JP 0
ja-unnamed ja unnamed firefox production ja-JP 0
ja-named ja normal firefox production ja-JP 0
tc-delay zh-Hant unnamed firefox hold-success zh-HK 0
tc-failure zh-Hant unnamed firefox hold-fail zh-HK 0
tc-chromium zh-Hant unnamed chromium hold-success zh-HK 0
final-old-ja ja unnamed firefox probe-old ja-JP 0
final-new-ja ja unnamed firefox probe-candidate ja-JP 0
final-old-ko ko unnamed firefox probe-old ko-KR 0
final-new-ko ko unnamed firefox probe-candidate ko-KR 0
final-old-tc zh-Hant unnamed chromium probe-old zh-HK 0
final-new-tc zh-Hant unnamed chromium probe-candidate zh-HK 0
final-old-named ja normal firefox probe-old ja-JP 0
final-new-named ja normal firefox probe-candidate ja-JP 0
final-old-chrome-ja ja unnamed chromium probe-old ja-JP 0
final-new-chrome-ja ja unnamed chromium probe-candidate ja-JP 0
korean-old ko unnamed firefox probe-old ko-KR 1
korean-new ko unnamed firefox probe-candidate ko-KR 1
CASES
python verify.py
