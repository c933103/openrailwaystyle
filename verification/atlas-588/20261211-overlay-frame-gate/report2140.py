from pathlib import Path
import base64,io,json,hashlib
from PIL import Image,ImageChops
import numpy as np
p=Path(__file__).parent
def image(d,i):return Image.open(d/f'webgl-{i}-cold.png').convert('RGB')
def cold(d):
 ds=[json.loads(f.read_text()) for f in sorted(d.glob('sample-*.json'))]
 cases=[]
 for i,v in enumerate(ds):
  spans=v['observation']['drawSpans']; assert spans and not v['errors']
  t=v['differentials']; assert len(t['trace'])==22
  row={'arm':v['arm'],'serializeOnInitialOverlay':spans[0]['reads'],
       'overlayMs':round(spans[0]['measureEnd']-spans[0]['begin'],2),
       'firstFeaturePollMs':round(v['milestones'][0]['first']['now'],2),
       'tiles':len(v['ledger']),'validatorMatrix':t}
  cases.append(row)
 assert len(cases)==4
 canon=lambda q:([dict((k,v) for k,v in o.items() if k!='calls') for o in q['validatorMatrix']['trace']],q['validatorMatrix']['ids'])
 assert all(canon(q)==canon(cases[0]) for q in cases)
 comparisons=[]
 for a,b in ((0,1),(2,3)):
  diff=ImageChops.difference(image(d,a),image(d,b))
  comparisons.append({'pair':[a,b],'imagesExactlyEqual':not diff.getbbox()})
 return {'cases':cases,'pixels':comparisons}
def open_trace(d):
 f=next(d.glob('timeline-*.json')); tr=json.loads(f.read_text())['traceEvents']
 start=next(v for v in tr if v['name']=='navigationStart' and '?mode=infrastructure&' in v['args'].get('data',{}).get('documentLoaderURL',''))['ts']
 shots=sorted([v for v in tr if v['name']=='Screenshot' and v['args']['expected_display_time']>=start],key=lambda v:(v['args']['expected_display_time'],v['args']['frame_sequence']))
 assert shots,d
 bitmap=lambda t:np.asarray(Image.open(io.BytesIO(base64.b64decode(t['args']['snapshot']))).convert('RGB'),dtype=np.int16)
 req={t['args']['data']['requestId']:t['args']['data'].get('url','') for t in tr if t['name']=='ResourceSendRequest'}
 rts=[round((t['ts']-start)/1e3,2) for t in tr if t['name']=='ResourceReceiveResponse' and '/standard_railway_text_stations' in req.get(t['args']['data'].get('requestId'),'')]
 sts=[round((t['ts']-start)/1e3,2) for t in tr if t['name']=='ResourceSendRequest' and '/standard_railway_text_stations' in t['args']['data'].get('url','')]
 return start, [(s['args']['expected_display_time'],bitmap(s)) for s in shots], rts, sts
def delta(a,b):return abs(a-b).max(axis=2)
def signature(full,blank,feature,other,min_px=7):
 roi=np.zeros(blank.shape[:2],dtype=bool); h,w=roi.shape;roi[int(.30*h):int(.70*h),int(.22*w):int(.78*w)]=True
 mask=roi & (delta(feature,blank)>=45)&(delta(other,blank)<=14)&(delta(full,feature)<=20)&(delta(full,blank)>=42)
 assert mask.sum()>=min_px,(mask.sum(),blank.shape)
 return mask,full[mask],blank[mask]
def score(img,sig):
 mask,full,blank=sig;sub=img[mask]
 return float(np.mean(abs(sub-full).max(axis=1)+13<abs(sub-blank).max(axis=1)))
out={'compatibility':{x:cold(p/x) for x in ['desktop','dpr2']}}
if (p/'fresh-7'/'sample-chromium-0-webgl.json').exists():
 _,b,_,_=open_trace(p/'controls-blank');_,r,_,_=open_trace(p/'controls-no-station');_,s,_,_=open_trace(p/'controls-no-rail')
 _,f,_,_=open_trace(p/'fresh-0')
 blank,rail,station,full=b[-1][1],r[-1][1],s[-1][1],f[-1][1]
 sigs=[signature(full,blank,rail,station),signature(full,blank,station,rail)]
 neg={key:[round(score(im,sig),3) for sig in sigs] for key,im in [('blank',blank),('rail-only',rail),('station-only',station),('full',full)]}
 assert neg=={'blank':[0.0,0.0],'rail-only':[1.0,0.0],'station-only':[0.0,1.0],'full':[1.0,1.0]},neg
 times=[]
 for d in sorted(p.glob('fresh-*')):
  nav,frames,rts,sts=open_trace(d); run=json.loads(next(d.glob('sample-*.json')).read_text())
  sx=[(round((ts-nav)/1e3,2),*[round(score(im,sig),3) for sig in sigs]) for ts,im in frames]
  first=next((i for i,(t,a,b) in enumerate(sx) if a>=.25 and b>=.25),None)
  assert first is not None,(d,sx)
  t=run['observation']['drawSpans'][0]
  times.append({'run':d.name,'arm':run['arm'],'featureFrameBracketMs':[sx[first-1][0] if first else None,sx[first][0]],
                'targetFrameScore':sx[first][1:],'observedFinalScore':sx[-1][1:],'frames':len(frames),
                'overlayEndsAtMsRelativeToTimeOrigin':round(t['measureEnd'],2),'firstStationLayerRequestMs':min(sts) if sts else None,'firstStationLayerResponseMs':min(rts) if rts else None,'overlayMs':round(t['measureEnd']-t['begin'],2),'responses':len(run['ledger'])})
 out['frames']={'maskPixels':[int(v[0].sum()) for v in sigs],'negativeControls':neg,'trials':times}
print(json.dumps(out,indent=2))
