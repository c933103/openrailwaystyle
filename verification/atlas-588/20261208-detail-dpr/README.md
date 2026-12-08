# Atlas #588: More detail rail and label paint at two device pixel ratios

The fixture used the packaged source at PR #615 head `d53aa8b1477f6a97c3cea32926a8e30f2dd00cb6` (the final commit modifies only a separate browser test). App version `20261208-symbol-fade-retire-1`, Chromium 158.0.8127.0 with SwiftShader, installed service-worker-controlled page. The test varied the real browser's device scale factor at each identical CSS viewport. HTTPS traffic was answered by a loopback-only fixture; no external provider was contacted. Each sample is one stationary full detail cycle, not a real-device benchmark or a p95 result.

| CSS viewport | DPR | Renderer | Rail core in CSS px, normal → high → highest → reset | Station title ink height, same order |
|---|---:|---|---|---|
| 1024×720 | 1 | WebGL | 5 → 2 → 2 → 5 | 17 → 8 → 4 → 17 |
| 390×700 | 1 | WebGL | 5 → 2 → 2 → 5 | 17 → 8 → 4 → 17 |
| 1024×720 | 2.625 | WebGL | 5 → 2 → 2 → 5 | 17 → 9 → 4 → 17 |
| 390×700 | 2.625 | WebGL | 5 → 2 → 2 → 5 | 17 → 8 → 3 → 17 |
| Both | 1 | Canvas | 5 → 5 → 5 → 5 | 17 throughout |
| Both | 2.625 | Canvas | 5 → 5 → 5 → 5 | 16 throughout |

Rail counts are strongly colored core pixels, not antialiased geometric widths; the glyph value is the bounding height of dark ink in the isolated title region. See the 1:1 CSS-pixel montage and exact compact metrics. At highest some WebGL cases still reported other tiles pending at capture; both the rail and title were present, and all reset camera hashes matched. No full-frame parity claimed. Both renderers and DPRs showed the same sampled fixture request counts by viewport (desktop 80 then 216; phone 32 then 96), **no new base rail reads at either detail level**, and no fixture tile reads at reset. Counts are this synthetic provider only, over the per-step capture windows, not a production network budget.

The app increases logical layout 2×/4× and applies an inverse CSS transform to WebGL, offsets camera zoom by +1/+2, and divides WebGL pixel ratio by the same factor so physical backing dimensions remain unchanged. Canvas instead keeps its drawing geometry and raises the tile/style selection zoom; its ground camera/output stay the same size. The matched evidence rules out both a device-density-only effect and a base railway fetch problem. It also exposed a concrete UI mismatch: Canvas uses the WebGL formatter, so its readout claimed “drawn at 50%/25%” although nothing on the screen scaled that way. The button tooltip already distinguishes tile detail in Canvas. This branch changes neither rendering nor UI. Keep the full behavior tracked under #588 / Canvas parity #501, not in #615's fade-retirement fix. A durable parity fix should decide the shared contract for tile/style detail vs visible symbol sizes before changing either renderer; do not hardcode size for this test station.

Reproduce on the pinned source with normal frontend dependencies and `npm run build` (packaged style, app and vendor files in `styles/`). Copy the provided harness into `scripts/`, run from that checkout, and use the same output folder for both DPRs:
```sh
mkdir -p OUT/png
for dpr in 1 2.625; do
  CHROMIUM_EXECUTABLE=/path/to/chromium ATLAS_DPR="$dpr" ATLAS_PNG_DIR="$PWD/OUT/png" \
    ATLAS_NATIVE_OUTPUT="$PWD/OUT/dpr-$dpr.json" ATLAS_NATIVE_VIEWS=1024x720,390x700 \
    ATLAS_NATIVE_REPEATS=1 node scripts/measure-atlas-dpr-0940.mjs
done
cp /path/to/analyze.py OUT/
python3 OUT/analyze.py
```
Pillow is needed for the screenshot analysis. Content SHA-256: built world style `5b471a86659f980be18ba4ea15e8f2984194905e19b9daf22ae8f6f013cdbff1`; MapLibre `270223788b5bac232fb4c0e26fdfb4f46a40b378e713b9ba5b7ffc2ae5405038`; Canvas runtime `32aa7c21e8ca090a86c993ffed1c14f7b8fd05988cee9172df0c69e7b53fc21c`. No production code or test gate is changed on this evidence-only branch.
