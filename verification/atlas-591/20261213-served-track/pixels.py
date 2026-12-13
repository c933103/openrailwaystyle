"""Read saved frames and compare the actual ink around the two positions."""
from pathlib import Path
from PIL import Image, ImageChops
import json
import sys

root, out = map(Path, sys.argv[1:])
out.mkdir(parents=True, exist_ok=True)
result = {}
for scene in ("parallel", "urban"):
    for renderer in ("webgl", "canvas"):
        prefix = f"{scene}-{renderer}"
        paths = [root / f"{prefix}-{a}" for a in ("stock", "candidate")]
        images = [Image.open(p / "paint.png").convert("RGB") for p in paths]
        readings = [json.loads((p / "receipt.json").read_text()) for p in paths]
        diff = ImageChops.difference(*images)
        rows = [v["evidence"] for v in readings]
        coordinates = [rows[0][0]["paintedMarker"], rows[1][0]["paintedMarker"]]
        coordinates += [r["paintedMarker"] for r in rows[0][1:]]
        counts = []
        for px, py in coordinates:
            x, y = round(px), round(py)
            cr = diff.crop((x-4, y-4, x+5, y+5))
            counts.append(sum(pixel != (0,0,0) for pixel in cr.get_flattened_data()))
        assert all(n > 0 for n in counts[:2]), (prefix, counts)
        # Frame pixels in other labels/rings need not stabilize with the
        # same antialiasing/density tween. The measured control positions must.
        for u, v in zip(rows[0][1:], rows[1][1:]):
            assert max(abs(x-y) for x,y in zip(u["paintedMarker"],v["paintedMarker"])) < .05
        left, top = round(coordinates[0][0])-43, round(min(p[1] for p in coordinates[:2]))-12
        box = (left,top,left+86,round(max(p[1] for p in coordinates[:2]))+30)
        strips = [im.crop(box) for im in images]
        sheet = Image.new("RGB", (2*strips[0].width, strips[0].height))
        for i, im in enumerate(strips):
            sheet.paste(im, (i*im.width,0))
        sheet.save(out / f"{prefix}-side-by-side.png")
        result[prefix] = {"changedPixelsIn9pxSquares":dict(zip(("old","proved","stale","ambiguous"),counts)),
                          "stockGapCssPx":rows[0][0]["distance"],
                          "candidateGapCssPx":rows[1][0]["distance"],
                          "raw":readings}
(out / "results.json").write_text(json.dumps(result,indent=2)+"\n")
