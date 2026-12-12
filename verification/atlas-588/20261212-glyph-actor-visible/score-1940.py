from pathlib import Path
import sys,io,base64,json,hashlib,statistics,collections
import numpy as np
from PIL import Image
p=Path(sys.argv[1])
def data(i):
 d=p/f'arm{i:02}'
 s=json.loads((d/'sample-chromium-0-webgl.json').read_text())
 assert not s['errors'],s['errors']
 return d,s
def digest(x):return hashlib.sha256(x).hexdigest()
def packet(i):
 d,s=data(i)
 tr=json.loads((d/'timeline-0-webgl.json').read_bytes())['traceEvents']
 nav=next(x for x in tr if x['name']=='navigationStart' and '?mode=infrastructure&' in x['args'].get('data',{}).get('documentLoaderURL',''))
 shot=[x for x in tr if x['name']=='Screenshot' and x['args']['expected_display_time']>=nav['ts']]
 shot.sort(key=lambda x:(x['args']['expected_display_time'],x['args']['frame_sequence']))
 return d,s,nav,shot
def image(x):return np.asarray(Image.open(io.BytesIO(base64.b64decode(x['args']['snapshot']))).convert('RGB'),dtype=np.int16)
def diff(a,b):return abs(a-b).max(axis=2)
def mask(full,blank,f,other):
 h,w=blank.shape[:2]
 roi=np.zeros((h,w),dtype=bool)
 roi[int(.30*h):int(.70*h),int(.22*w):int(.78*w)]=True
 m=roi&(diff(f,blank)>=45)&(diff(other,blank)<=14)&(diff(full,f)<=20)&(diff(full,blank)>=42)
 assert int(m.sum())>=7,m.sum()
 return m,full[m],blank[m]
def score(im,s):
 m,f,b=s;v=im[m]
 return float(np.mean(abs(v-f).max(axis=1)+13<abs(v-b).max(axis=1)))
blank,station,rail,full=[image(packet(i)[3][-1]) for i in range(4)]
masks=[mask(full,blank,rail,station),mask(full,blank,station,rail)]
negative=[[score(x,m) for m in masks] for x in (blank,rail,station,full)]
assert negative==[[0,0],[1,0],[0,1],[1,1]],negative
events=['worker-post','main-receive','main-handler-start','main-handler-end','main-post-return','worker-receive','worker-process','worker-resolved']
def stats(v):return [round(min(v),2),round(statistics.median(v),2),round(max(v),2)] if v else None
def stages(s):
 k=s['kernelLog']; by_id=collections.defaultdict(dict)
 for stage,aid,t,_,v in k:
  if stage.removeprefix('glyph-') in events:
   event=stage.removeprefix('glyph-')
   assert event not in by_id[aid]
   by_id[aid][event]=(t,v)
 assert all(set(d)==set(events) for d in by_id.values()),by_id
 segments={f'{a}→{b}':stats([d[b][0]-d[a][0] for d in by_id.values()]) for a,b in list(zip(events,events[1:]))+[('worker-post','worker-resolved')]}
 body=[x for x in k if x[0]=='glyph-body-return']; parsed=[x for x in k if x[0]=='glyph-pbf-parsed']
 path=s['glyphLedger']
 return dict(messages=len(by_id),segments=segments,parseTime=stats([b[2]-a[2] for a,b in zip(body,parsed)]),
  cloned=stats([x[4] for x in k if x[0]=='glyph-bitmap-clone']),
  afterRouteRelease=stats([x[2]-path[0][3] for x in body]) if path else None,
  providerHold=stats([x[3]-x[2] for x in path]),
  bodyBytes=[x[4] for x in body],glyphCounts=[x[4] for x in parsed],
  protocols=[[x[0],x[2],x[4]] for x in k if x[0].startswith(('glyph-pool','glyph-augment'))])
result={'masks':[int(m[0].sum()) for m in masks],'negativeControls':negative,'runs':[]}
for i in range(3,14):
 d,s=data(i)
 row={'arm':i,'browser':s['browser'],'fixturePaths':digest(repr(sorted((t[1],t[2],t[-1]) for t in s['ledger'])).encode()),'finalCanvas':digest((d/'webgl-0-cold.png').read_bytes()),'tileCount':len(s['ledger']),'tileBytes':sum(x[-1] for x in s['ledger']),'railStationFeaturePoll':s['milestones'][0]['first']['now'],'stages':stages(s)}
 if i<8 or i>=10:
  _,_,n,shots=packet(i)
  vals=[[(x['args']['expected_display_time']-n['ts'])/1000,*[score(image(x),m) for m in masks],x['args']['frame_sequence']] for x in shots]
  j=next(j for j,x in enumerate(vals) if min(x[1:3])>=.25); assert min(vals[-1][1:3])>=.25
  row['frames']=vals
  row['negativePositiveMs']=[vals[j-1][0] if j else None,vals[j][0]]
  for j2 in (max(0,j-1),j):
   (d/f'frame-{j2}.jpg').write_bytes(base64.b64decode(shots[j2]['args']['snapshot']))
 result['runs'].append(row)
for i in range(4):
 d,_,n,shots=packet(i)
 (d/'calibration.jpg').write_bytes(base64.b64decode(shots[-1]['args']['snapshot']))
print(json.dumps(result,indent=2))
