from pathlib import Path
from PIL import Image
import numpy as np
import json,sys,hashlib
src,dst=map(Path,sys.argv[1:3])
def pixels(p): return np.array(Image.open(p).convert('RGB'),dtype=np.int32)
def marker(im): return ((im-[227,23,71])**2).sum(axis=2)<45**2
out={}
for mode in ('before','envelope'):
    base=src/'motion'/mode
    raw=json.loads((base/'receipt.json').read_text())
    suite=dst/'motion'/mode; suite.mkdir(parents=True,exist_ok=True)
    rows=[]
    for stage in ('initial','pan','fractional','return'):
        tag={'initial':''}.get(stage,'-'+stage)
        reference=pixels(base/f'station-6{tag}.png'); reference_mask=marker(reference)
        for scenario in (0,1,6):
            receipt=next(r for r in raw if (r['scenario'],r['stage'])==(scenario,stage))
            fn=f'station-{scenario}{tag}.png'
            im=pixels(base/fn); m=marker(im)
            Image.fromarray(im[188:370,165:675].astype(np.uint8)).save(suite/fn,optimize=True)
            rows.append(dict(stage=stage,scenario=scenario,marker=int(m.sum()),reference=int(reference_mask.sum()),
                 changed=int((reference_mask&np.any(im!=reference,axis=2)).sum()),
                 lost=int((reference_mask&~m).sum()),label=receipt['native']['hits'],anchor=receipt['native']['anchors'],
                 fullRgbSha256=hashlib.sha256(im.astype(np.uint8).tobytes()).hexdigest()))
    out[mode]=rows
assert any(r['lost'] for r in out['before'] if r['scenario']==1),out
assert not any(r['changed'] for r in out['envelope']),out
assert all(r['label']==1 for r in out['envelope'] if r['scenario'] in (0,1)),out
(dst/'motion.json').write_text(json.dumps(out,indent=2)+'\n')
for k,rows in out.items(): print(k,[(r['stage'],r['scenario'],r['marker'],r['lost'],r['anchor']) for r in rows])
