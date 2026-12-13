from pathlib import Path
import json, sys
import numpy as np
from PIL import Image
root=Path(sys.argv[1])
rows=json.loads((root/'rows.json').read_text())
out=[]
def stats(img,color):
    y,x=np.nonzero(((img-np.array(color))**2).sum(axis=2)<45**2)
    return dict(count=len(x),x=float(x.mean()) if len(x) else None,y=float(y.mean()) if len(y) else None)
for idx,(row,expected,anchor) in enumerate(zip(rows,[1,0,1],[['top'],[],['bottom']])):
    path=root/f'collision-{idx}.png'
    if not path.exists(): path=path.with_suffix('.ppm')
    img=np.array(Image.open(path).convert('RGB'), dtype=np.int32)
    t=stats(img,[39,255,122]); o=stats(img,[238,155,24]); h=stats(img,[128,83,238]); m=stats(img,[227,23,71])
    assert row['target']==expected and row['obstacle']==1 and row['marker']==1
    assert row['anchor']==anchor
    assert o['count']>=20 and m['count']==32
    assert (t['count']>100 and h['count']>50) if expected else (t['count']==h['count']==0)
    out.append(dict(**row,traditional=t,horizontal=h,obstacle_ink=o,marker_ink=m))
assert len(out)==3
assert abs(out[0]['traditional']['x']-out[2]['traditional']['x'])<1
assert out[0]['traditional']['y']-out[2]['traditional']['y']>40
print(json.dumps(out,indent=2))
