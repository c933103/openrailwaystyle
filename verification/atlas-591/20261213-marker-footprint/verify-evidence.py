"""Recompute red marker conservation in the exact restored witness crops."""
from pathlib import Path
from PIL import Image
import numpy as np
import json,sys
root=Path(sys.argv[1])
def load(file): return np.array(Image.open(file).convert('RGB'),dtype=np.int32)
def mask(a): return ((a-[227,23,71])**2).sum(axis=2)<45**2
def check(im,base):
    actual,nominal=mask(im),mask(base)
    return int(actual.sum()),int((nominal&~actual).sum()),int((nominal&np.any(im!=base,axis=2)).sum())
measurements=json.loads((root/'measurements.json').read_text())
n=0
for group,rs in measurements.items():
    base=load(root/group/'station-6.png')
    for r in rs:
        im=load(root/group/f"station-{r['scenario']}.png")
        assert check(im,base)==(r['paintedMarker'],r['markerPixelsLost'],r['markerPixelsChanged']), (group,r)
        n+=1
motion=json.loads((root/'motion.json').read_text())
for group,rs in motion.items():
    for r in rs:
        suffix=('-'+r['stage']) if r['stage']!='initial' else ''
        im=load(root/'motion'/group/f"station-{r['scenario']}{suffix}.png")
        base=load(root/'motion'/group/f'station-6{suffix}.png')
        assert check(im,base)==(r['marker'],r['lost'],r['changed']),(group,r)
        n+=1
print(f'{n} restored crops match the marker-area receipts.')
