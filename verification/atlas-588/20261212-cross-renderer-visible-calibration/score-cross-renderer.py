"""Calibrate visual rails independently of station pixels for each renderer."""
import base64,hashlib,io,json,sys
from pathlib import Path
import numpy as np
from PIL import Image
p=Path(sys.argv[1])
phases=('blank','no-station','no-rail','full')
def packet(d,renderer):
 f=d/f'timeline-0-{renderer}.json'
 s=json.loads((d/f'sample-chromium-0-{renderer}.json').read_bytes())
 tr=json.loads(f.read_bytes())['traceEvents']
 nav=next(x for x in tr if x['name']=='navigationStart' and '?mode=infrastructure&' in x['args'].get('data',{}).get('documentLoaderURL',''))
 shots=sorted([x for x in tr if x['name']=='Screenshot' and x['args']['expected_display_time']>=nav['ts']],key=lambda x:(x['args']['expected_display_time'],x['args']['frame_sequence']))
 def img(x):return np.asarray(Image.open(io.BytesIO(base64.b64decode(x['args']['snapshot']))).convert('RGB'),dtype=np.int16)
 return s,nav,shots,img
def D(a,b):return abs(a-b).max(axis=2)
def mk(full,blank,f,other):
 h,w=blank.shape[:2]; roi=np.zeros((h,w),dtype=bool);roi[int(.30*h):int(.70*h),int(.22*w):int(.78*w)]=True
 mask=roi&(D(f,blank)>=45)&(D(other,blank)<=14)&(D(full,f)<=20)&(D(full,blank)>=42)
 assert mask.sum()>=7,(int(mask.sum()),blank.shape)
 return mask,full[mask],blank[mask]
def score(im,sig):
 m,f,b=sig;v=im[m];return float(np.mean(abs(v-f).max(axis=1)+13<abs(v-b).max(axis=1)))
report={}
for renderer in ('webgl','canvas'):
 try:
  samples={x: packet(p/f'{renderer}-{x}',renderer) for x in phases}
  blank,rail,station,full=[img(shots[-1]) for s,nav,shots,img in samples.values()]
  masks=[mk(full,blank,rail,station),mk(full,blank,station,rail)]
  neg=[[score(x,m) for m in masks] for x in (blank,rail,station,full)]
  assert neg==[[0,0],[1,0],[0,1],[1,1]],neg
  arms=sorted(d for d in p.iterdir() if d.is_dir() and d.name[:2].isdigit() and d.name.endswith(renderer))
  result=[]
  for d in arms:
   s,n,shots,img=packet(d,renderer)
   assert s['errors']==[],s['errors']
   vals=[[(x['args']['expected_display_time']-n['ts'])/1000,*[score(img(x),m) for m in masks]] for x in shots]
   j=next(i for i,x in enumerate(vals) if min(x[1:])>=.25); assert min(vals[-1][1:])>=.25
   row={'run':d.name,'firstBothEstimateMs':vals[j][0],'lastNegativeEstimateMs':vals[j-1][0] if j else None,
        'firstRailMs':next(x[0] for x in vals if x[1]>=.25),'firstStationMs':next(x[0] for x in vals if x[2]>=.25),
        'readinessWitnessMs':s['milestones'][0]['first']['now'],'estimatedSamples':len(vals),
        'device':s['gpu']['auxAttributes']['glRenderer'],'browser':s['browser'],
        'tileCount':len(s['ledger']),'tileBytes':sum(x[-1] for x in s['ledger']),
        'capturedFrameSha256':hashlib.sha256(img(shots[j]).tobytes()).hexdigest(),
        'finalCanvasSha256':hashlib.sha256((d/f'{renderer}-0-cold.png').read_bytes()).hexdigest(),
        'providerLedgerSha256':hashlib.sha256(json.dumps(sorted((x[1],x[2],x[-1]) for x in s['ledger'])).encode()).hexdigest()}
   result.append(row)
   base_bytes=base64.b64decode(shots[j]['args']['snapshot'])
   target=Path(p/f'first-{renderer}.jpg')
   if not target.exists():target.write_bytes(base_bytes)
  report[renderer]={'masks':[int(m[0].sum()) for m in masks],'negativeControlScores':neg,'observations':result}
 except Exception as e:
  report[renderer]={'error':str(e),'type':type(e).__name__}
print(json.dumps(report,indent=2))
