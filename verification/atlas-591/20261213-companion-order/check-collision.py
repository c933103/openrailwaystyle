import json,pathlib,sys
from PIL import Image
import numpy as np
root=pathlib.Path(sys.argv[1])
rows=json.loads((root/'receipt.json').read_text())
want=[('top',1),('top',0),('top',1),('bottom',1),('top',1),('top',0),('top',1)]
measurements=[]
for i,(r,(anchor,visible)) in enumerate(zip(rows,want,strict=True)):
    assert r['obstacle'] and r['marker'] and bool(r['target'])==bool(visible),(i,r)
    data=np.array(Image.open(root/f'collision-{i}.png').convert('RGB'),dtype=np.int32)
    def count(rgb):return int((((data-rgb)**2).sum(axis=2)<45**2).sum())
    v,h=count([39,255,122]),count([128,83,238])
    assert min(v,h)>25 if visible else max(v,h)==0,(i,v,h,r)
    if visible: assert anchor in r['anchor'],(i,r)
    measurements.append(dict(mode=r['mode'],anchor=anchor if visible else None,traditionalPixels=v,horizontalPixels=h,marker=r['marker']))
print(json.dumps(measurements,indent=2))
