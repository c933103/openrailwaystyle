from pathlib import Path
import json, sys
import numpy as np
from PIL import Image
roots=dict(zip(('colored','plain'),map(Path,sys.argv[1:3]),strict=True))
receipts={arm:json.loads((p/'receipt.json').read_text()) for arm,p in roots.items()}
def pix(arm,idx):
    png=roots[arm]/f'station-{idx}.png'
    replay=png if png.exists() else png.with_suffix('.ppm')
    return np.asarray(Image.open(replay).convert('RGB'), dtype=np.int32)
def near(img,rgb): return ((img-rgb)**2).sum(axis=2)<45**2
def stat(a,b): return [int(x) for x in (a.sum(),b.sum(),(a&b).sum(),(a^b).sum())]
blank=pix('colored',5)
assert np.array_equal(blank,pix('plain',5))
assert all(rows[5]['onRail'] and rows[5]['counts']['traditional']['n']==0 for rows in receipts.values())
rows=[]
for idx, (tagged, plain) in enumerate(zip(receipts['colored'][:5],receipts['plain'][:5])):
    assert tagged['scenario']==plain['scenario']==idx and tagged['onRail'] and plain['onRail']
    t,p=pix('colored',idx),pix('plain',idx)
    mg,h,v=near(t,[39,255,122]),near(t,[128,83,238]),near(p,[39,255,122])
    marker=stat(*[near(x,[227,23,71]) for x in (t,p)])
    rail_masks=[near(x,[19,185,241]) for x in (t,p)]
    rail=stat(*rail_masks)
    # Mixed-script ink can legitimately cover rail. Any mask difference must
    # lie on a background pixel painted over by text in at least one arm.
    blank_rail=near(blank,[19,185,241])
    ink_any=np.any(t!=blank,axis=2)|np.any(p!=blank,axis=2)
    assert not np.any((rail_masks[0]^rail_masks[1])&~(blank_rail&ink_any))
    assert marker[3]==0 and marker[2]>0 and rail[2]>0
    traditional=stat(mg,v&mg)
    assert traditional[0]==traditional[2]>30, (idx,traditional)
    # Compare support against a no-text image rather than comparing different RGB values.
    # Ignore changes under 12/255 per channel so barely antialiased pixels aren't misclassified.
    ink=stat(np.max(np.abs(t-blank),axis=2)>=12,np.max(np.abs(p-blank),axis=2)>=12)
    assert ink[2]>=.95*max(ink[:2]), (idx,ink)
    assert (not idx) or h.sum()>=20
    rows.append(dict(scenario=idx,label_ink_colored_plain_intersection_xor=ink,
      traditional_pixels_in_plain=traditional[2],traditional_pixels_colored=traditional[0],
      marker_pixels=marker[2],rail_pixels_shared=rail[2],rail_pixels_mask_xor=rail[3],dx=tagged['dx']-receipts['colored'][0]['dx'],
      dy=tagged['dy']-receipts['colored'][0]['dy']))
if len(sys.argv)>3 and sys.argv[3]=='fixed':
    assert all(abs(x['dx'])<1 and abs(x['dy'])<1 for x in rows), 'traditional origin drifted'
elif len(sys.argv)>3 and sys.argv[3]=='drift':
    assert any(abs(x['dx'])>=1 or abs(x['dy'])>=1 for x in rows), 'control did not reproduce drift'
print(json.dumps(rows,indent=2))
