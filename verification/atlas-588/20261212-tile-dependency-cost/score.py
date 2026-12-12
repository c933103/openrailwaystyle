from pathlib import Path
from collections import Counter, defaultdict
from statistics import median
import json, math, hashlib, re, sys
base=Path(sys.argv[1] if len(sys.argv)>1 else '.')
data=[]
validation=[]
def fmt(v): return round(v,3)
def q(x,p): return sorted(x)[max(0,math.ceil(p*len(x))-1)]
def stats(x): return dict(n=len(x),p50=fmt(median(x)),p95=fmt(q(x,.95)),max=fmt(max(x)),sum=fmt(sum(x)))
for arm in ['trace','split','stock','mobile','full','font-0','font-1','font-2','font-3']:
 for p in sorted((base/arm).glob('sample-*.json')):
  z=json.loads(p.read_text()); mode=z['mode']; density=z['density']; origin=z['observation']['trace']['start']
  phases=z['milestones']
  bounds=[(r['name'],r['begin']) for r in phases]
  before=phases[0]['first']['now']
  timings=defaultdict(list); gauges=defaultdict(Counter); starts=Counter(); initial=defaultdict(list)
  for stage, source, t, dt, n in z.get('kernelLog',[]):
   assert math.isfinite(dt) and dt >= 0
   t=t-origin
   assert -1<t<60000,(stage,t)
   phase=next(k for k,m in reversed(bounds) if m-1<=t)
   family=source.split('://')[0] if '://' in source else source.split('/')[0]
   if family=='atlasbase' or family in ('openmaptiles','base'): continue
   key=(phase,stage,family)
   timings['|'.join(key)].append(dt)
   gauges[stage][family]+=1
   starts[phase]+=1
   if phase=='cold' and t+dt<=before:
    initial['|'.join((stage,family))].append(dt)
  hashes={}
  for m in phases:
   f=base/arm/f"{mode}-{p.stem.split('-')[-2]}-{m['name']}.png"
   if f.exists():hashes[m['name']]=hashlib.sha256(f.read_bytes()).hexdigest()
  wire=defaultdict(Counter); totals=Counter()
  for k,url,qry,arrive,done,byt in z['ledger']: wire[k][url+qry]+=1;totals[k]+=byt
  glyphs=[dict(phase=phase,path=path,start=fmt(start-origin),released=fmt(end-origin),bytes=qty) for phase,path,start,end,qty in z.get('glyphLedger',[])]
  data.append(dict(glyphs=glyphs,arm=arm,sample=p.stem,renderer=mode,density=density,browser=z['browser'],dpr=z['deviceScaleFactor'],errors=z['errors'],firstRailAndStationFeaturePolledMs=fmt(before),milestones=[dict(name=m['name'],cameraHash=m['settled']['fragment'],feature=m['settled']['web'] or m['settled']['flat']) for m in phases],stats={s:stats(x) for s,x in timings.items()},preFirstFeaturePoll={s:stats(x) for s,x in initial.items()},phaseKernelEvents=starts,providerPaths=wire,providerBytes=totals,screenshotSha=hashes))
for a in data:
 if a['arm']!='stock':continue
 for b in data:
  if b['arm'] not in ('trace','split','full') or a['density']!=b['density'] or a['renderer']!=b['renderer']:continue
  validation.append(dict(stock=a['sample'],diagnostic=b['arm']+'/'+b['sample'],density=a['density'],renderer=a['renderer'],matchedProviderPaths=a['providerPaths']==b['providerPaths'],matchedProviderBytes=a['providerBytes']==b['providerBytes'],matchedScreenshots=[phase for phase,hash in a['screenshotSha'].items() if b['screenshotSha'].get(phase)==hash]))
out=dict(data=data,diagnosticControls=validation)
(base/'scored.json').write_text(json.dumps(out,indent=2)+'\n')
for a in data:
 print(a['arm'],a['renderer'],a['density'],a['firstRailAndStationFeaturePolledMs'],a['errors'],dict(a['phaseKernelEvents']),dict(a['providerBytes']))
 for k,x in a['stats'].items():
  if k.startswith('cold|') or ('pan-return' in k and x['n']):
   print(' ',k,x)
print('MATCHED',validation)
