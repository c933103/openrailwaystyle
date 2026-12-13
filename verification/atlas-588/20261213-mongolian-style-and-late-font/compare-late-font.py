from PIL import Image, ImageChops
from pathlib import Path
import json,sys,hashlib
root=Path(sys.argv[1])
arms=['before','after']; results={}
rows={}
for arm in arms:
  d=root/('late2-'+arm)
  s=json.loads(next(d.glob('sample-*.json')).read_text())
  assert (d/'exit').read_text().strip()=='0' and not s['errors']
  obs={m['name']:m['settled']['web'] for m in s['milestones']}
  assert obs['font-pending']['rail'] and obs['font-pending']['station']
  assert len(obs['stable-infrastructure']['labels'])==28
  assert obs['infrastructure-return']['labels']==obs['stable-infrastructure']['labels']
  rows[arm]={'fontSlices':s['fontSlices'],'generation':s['kernelLog'],'pending':{k:obs['font-pending'][k] for k in ('rail','station','labels')},'phaseLabels':{k:len(v['labels']) for k,v in obs.items()},'assets': s['glyphLedger']}
  pending=Image.open(d/'webgl-0-font-pending.png').convert('RGB')
  final=Image.open(d/'webgl-0-stable-infrastructure.png').convert('RGB')
  rows[arm]['pendingToReadyPixels']=sum(px!=(0,0,0) for px in ImageChops.difference(pending,final).getdata())
files0=list((root/'late2-before').glob('*.png')); 
for path in files0:
  a=Image.open(path).convert('RGB')
  other=root/'late2-after'/path.name
  b=Image.open(other).convert('RGB')
  results[path.name]=sum(px!=(0,0,0) for px in ImageChops.difference(a,b).getdata())
normal={}
for name in ('stable-infrastructure','speed','infrastructure-return'):
  sample='webgl-0-'+name+'.png'
  reference=Image.open(root/'rep-1-before-dense'/sample).convert('RGB')
  for arm in arms:
    observed=Image.open(root/('late2-'+arm)/sample).convert('RGB')
    normal[arm+':'+name]=sum(px!=(0,0,0) for px in ImageChops.difference(reference,observed).getdata())
assert not any(results.values()),results
assert not any(normal.values()),normal
print(json.dumps({'samePhasePixelDiff':results,'readyVsUndelayedPixelDiff':normal,'arms':rows},ensure_ascii=False,indent=2))
