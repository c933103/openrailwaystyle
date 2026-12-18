from pathlib import Path
from statistics import median
from math import ceil
import json,sys
labels=['stock-1','skip-1','skip-2','stock-2','stock-3','skip-3']
p=Path('comparison.json'); report=json.loads(p.read_text())
keys=('callback_p95','frame_interval_p95','frame_interval_max')
out={'runs':{}, 'paired':{},'arm_median':{}}
base=None
def p95(v):return round(sorted(v)[ceil(len(v)*.95)-1],3)
for n in labels:
  raw=json.loads(Path(n+'.json').read_text())['cases'][0]['stages']['motion']
  counts={scene: [(x['counts'],{k:x['coarse'][k] for k in ('input','admitted','tiles')}) for x in data['timings']] for scene,data in raw.items()}
  if base is None: base=counts
  assert counts==base, (n,'per-frame feature input/admission or visit count')
  values = report['runs'][n]
  for scene,t in values['motion'].items():
    t.update({k:sum((x['cache'].get(k) or 0) for x in raw[scene]['timings']) for k in ('unitScans','skippedUnitScans')})
    rows=raw[scene]['timings']
    t['stages']={name: {k:{'median':round(median(xs),3),'p95':p95(xs)} for k in metrics if (xs:=[x[name][k] for x in rows])} for name,metrics in {'stage':('line','density','labels','textDraw','otherGeometry'),'coarse':('lookup','sort','membership','style','submit')}.items()}
  out['runs'][n]=values
for scene in out['runs']['stock-1']['motion']:
  pair={}
  for i in range(1,4):
    stock=out['runs'][f'stock-{i}']['motion'][scene]
    skip=out['runs'][f'skip-{i}']['motion'][scene]
    pair[i]={k:round(skip[k]-stock[k],3) for k in keys}
  out['paired'][scene]=pair
  out['arm_median'][scene]={a:{k:median(out['runs'][f'{a}-{i}']['motion'][scene][k] for i in range(1,4)) for k in keys} for a in ('stock','skip')}
print(json.dumps(out,indent=2))
