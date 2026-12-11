import base64,io,json,hashlib,sys
from pathlib import Path
from PIL import Image
import numpy as np
root=Path(sys.argv[1])
def frames(d):
 f=next(d.glob('timeline-*.json'))
 t=json.loads(f.read_text())['traceEvents']
 start=next(v for v in t if v['name']=='navigationStart' and '?mode=infrastructure&' in v['args'].get('data',{}).get('documentLoaderURL',''))['ts']
 shots=sorted([v for v in t if v['name']=='Screenshot' and v['args']['expected_display_time']>=start],key=lambda v:(v['args']['expected_display_time'],v['args']['frame_sequence']))
 assert shots,d
 return [(round((v['args']['expected_display_time']-start)/1e3,2), np.asarray(Image.open(io.BytesIO(base64.b64decode(v['args']['snapshot']))).convert('RGB'),dtype=np.int16)) for v in shots]
def delta(a,b):return abs(a-b).max(axis=2)
def signature(full,blank,feature,other):
 roi=np.zeros(blank.shape[:2],dtype=bool); h,w=roi.shape;roi[int(.30*h):int(.70*h),int(.22*w):int(.78*w)]=True
 mask=roi & (delta(feature,blank)>=45)&(delta(other,blank)<=14)&(delta(full,feature)<=20)&(delta(full,blank)>=42)
 return mask,full[mask],blank[mask]
def score(img,sig):
 mask,full,blank=sig
 return float(np.mean(abs(img[mask]-full).max(axis=1)+13<abs(img[mask]-blank).max(axis=1))) if mask.any() else -1.
rows=[]
for mode,indices in [('webgl',range(4)),('canvas',range(4,8))]:
 d={i:frames(root/f'fresh-{i}') for i in indices}
 baseline=d[indices[0]][-1][1]
 controls={k:frames(root/f'controls-{mode}-{k}')[-1][1] for k in ('blank','no-station','no-rail')}
 blank,rail,station=(controls[k] for k in ('blank','no-station','no-rail'))
 masks=[signature(baseline,blank,rail,station),signature(baseline,blank,station,rail)]
 sizes=[int(m[0].sum()) for m in masks]
 negative={k:[round(score(v,m),3) for m in masks] for k,v in {**controls,'full':baseline}.items()}
 accepted= min(sizes)>=7 and negative=={'blank':[0.,0.],'no-station':[1.,0.],'no-rail':[0.,1.],'full':[1.,1.]}
 for i, fr in d.items():
  v=json.loads(next((root/f'fresh-{i}').glob('sample-*.json')).read_text())
  event=v['observation']['admission']
  def layer(u):
   if not u.startswith('https://openrailwaymap.app/') or u.split('?')[0].count('/')!=6: return
   k=u.split('/')[3].split(',')[0]
   return 'station' if k.startswith('standard_railway_text_stations') else ('rail' if k.startswith('railway_line_high') else 'other')
  e=[(t,p,u,x) for t,p,u,x in event if layer(u)]
  s=next(((t,u,x) for t,p,u,x in e if p=='pool-send' and layer(u)=='station'),None)
  rq=next(((t,u,x) for t,p,u,x in e if p=='pool-request' and layer(u)=='station'),None)
  same=next((t for t,p,u,x in e if rq and p=='pool-send' and u==rq[1] and t>=rq[0]),None)
  rail_sends=sum(p=='pool-send' and layer(u)=='rail' and t<s[0] for t,p,u,x in e) if s else None
  cap=max((x['originActive'] for t,p,u,x in e if p=='pool-send'),default=0)
  budget=[len(v['ledger']),sum(z[-1] for z in v['ledger'])]
  wire=hashlib.sha256(json.dumps(sorted((z[1],z[2],z[-1]) for z in v['ledger']),separators=(',',':')).encode()).hexdigest()
  mount=next((t for t,p,u,x in event if p in ('webgl-constructor','canvas-mount')),None)
  ss=[(t,*[round(score(img,m),3) for m in masks]) for t,img in fr] if accepted else []
  def bracket(fn):
   i=next((i for i,(_,a,b) in enumerate(ss) if fn(a,b)),None)
   return [ss[i-1][0] if i else None,ss[i][0]] if i is not None else None
  r=v['milestones'][0]['settled']
  image=Image.open(next((root/f'fresh-{i}').glob('*-cold.png'))).convert('RGB')
  roi=image.crop((int(.22*image.width),int(.30*image.height),int(.78*image.width),int(.70*image.height)))
  rows.append(dict(run=i,mode=mode,arm=v['arm'],requestBudget=budget,providerOriginPeak=cap,
   firstStationQueuedMs=round(same-rq[0],2) if same is not None else None,railBeforeStation=rail_sends,
   firstStationSendMs=round(s[0],2) if s else None,
   firstStationDemandMs=round(rq[0],2) if rq else None, mountMs=round(mount,2) if mount else None,
   providerDemandFingerprint=wire, rail=bracket(lambda a,b:a>=.25),station=bracket(lambda a,b:b>=.25),both=bracket(lambda a,b:a>=.25 and b>=.25),
   frameMasks=sizes,controlScores=negative,maskAccepted=accepted,settledWitness=r['web'] or r['flat'],
   settledRoiRGB=hashlib.sha256(roi.tobytes()).hexdigest(),frameScores=ss,errors=v['errors']))
print(json.dumps(rows,indent=2))
