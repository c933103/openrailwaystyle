from pathlib import Path
import base64, collections, io, json, statistics, sys
from urllib.parse import urlsplit
import numpy as np
from PIL import Image
root,controls=map(Path,sys.argv[1:3])
def trace(p): return json.loads(p.read_text())['traceEvents']
def bitmap(t): return np.asarray(Image.open(io.BytesIO(base64.b64decode(t['args']['snapshot']))).convert('RGB'),dtype=np.int16)
def shots(ev,start): return sorted([t for t in ev if t['name']=='Screenshot' and t['args']['expected_display_time']>=start],key=lambda t:(t['args']['expected_display_time'],t['args']['frame_sequence']))
def diff(x,y): return abs(x-y).max(axis=2)
def masks(mode):
 def final(group): return bitmap(shots(trace(next((controls/group).glob('timeline-*-'+mode+'.json'))),0)[-1])
 blank,rail,station,full=[final(d) for d in ('only-blank','only-tracks','only-stations','abbb')]
 roi=np.zeros(blank.shape[:2],dtype=bool);roi[20:296,185:456]=True
 m={}
 for k,a,b in [('rail',rail,station),('station',station,rail)]:
  pix=roi & (diff(a,blank)>=65) & (diff(b,blank)<=15) & (diff(full,a)<=27) & (diff(full,blank)>=55)
  assert pix.sum()>=20,(mode,k,pix.sum())
  m[k]=(pix,full[pix],blank[pix])
 return m
def score(frame,m):
 pix,full,blank=m;c=frame[pix]
 return float(np.mean(abs(c-full).max(axis=1)+15 < abs(c-blank).max(axis=1)))
def d(t): return t['args'].get('data',{})
def family(url):
 a=urlsplit(url)
 if a.hostname!='openrailwaymap.app': return None
 f=a.path.split('/')[1]
 return ('rail' if f.startswith('railway_line_high,') else 'station' if f.startswith('standard_railway_text_stations,') else 'other')
def process(p,m):
 ev=trace(p)
 meta=json.loads(p.with_name(p.name.replace('timeline-','sample-chromium-')).read_text())
 nav=next(t for t in ev if t['name']=='navigationStart' and '?mode=infrastructure&' in d(t).get('documentLoaderURL',''))
 start=nav['ts'];time=lambda t: round((t-start)/1000,2)
 film=[(time(s['args']['expected_display_time']),time(s['ts']),{k:round(score(bitmap(s),sig),3) for k,sig in m.items()}) for s in shots(ev,start)]
 found={}
 for k in ('rail','station','both'):
  ix=next((i for i,(_,_,v) in enumerate(film) if all(v[z]>=.25 for z in (('rail','station') if k=='both' else (k,)))),None)
  found[k]={'previous_ms':film[ix-1][0] if ix else None,'witness_ms':film[ix][0],'capture_event_ms':film[ix][1]} if ix is not None else None
 sends={d(t)['requestId']:t for t in ev if t['name']=='ResourceSendRequest' and family(d(t).get('url',''))}
 finishes={d(t)['requestId']:t for t in ev if t['name']=='ResourceFinish' and d(t).get('requestId') in sends}
 requests=[]
 expected={x[1]+x[2]:(x[-2],x[-1],x[5]) for x in meta['ledger']}
 for rid,t in sends.items():
  url=d(t)['url'];xs=urlsplit(url);path=xs.path+(('?'+xs.query) if xs.query else '')
  if path not in expected:continue
  f,x,b=expected[path]
  e=finishes.get(rid)
  requests.append(dict(id=rid,path=path,family=f,fixture_extra_ms=x,size=b,send_ms=time(t['ts']),finish_ms=time(e['ts']) if e else None,network_encoded_bytes=d(e).get('encodedDataLength') if e else None,thread=t['tid']))
 groups={}
 for k in ('rail','station','other'):
  data=[r['finish_ms'] for r in requests if r['family']==k and r['finish_ms'] is not None]
  groups[k]={'joined_responses':len(data),'first_finish_ms':min(data) if data else None,'last_finish_ms':max(data) if data else None}
 worker=[]
 sched={d(t)['traceId']:t for t in ev if t['name']=='SchedulePostMessage' and 'traceId' in d(t)}
 for t in ev:
  if not(t['name']=='FunctionCall' and t['ph']=='X' and d(t).get('url','').startswith('blob:http://127.0.0.1:')): continue
  if not start<=t['ts']<=start+1000*((found['both'] or {'witness_ms':film[-1][0]})['witness_ms']):continue
  invoke=next((j for j in ev if j['name']=='HandlePostMessage' and j['pid']==t['pid'] and j['tid']==t['tid'] and j['ts']<=t['ts']<=j['ts']+j.get('dur',0)),None)
  if invoke:
   rid=d(invoke).get('traceId');o=sched.get(rid)
   worker.append([rid,t['pid'],t['tid'],time(o['ts']) if o else None,time(t['ts']),time(t['ts']+t.get('dur',0)),round(t.get('dur',0)/1000,3),d(t).get('functionName')])
 return dict(mode=meta['mode'],delay=meta['delayGroup'],trial=p.name,find=found,similarity=film[-1][-1],responses=groups,payloads=len(meta['ledger']),requests=requests,worker_callbacks_before_both=worker,errors=meta['errors'])
trials=[]
for mode in ('canvas','webgl'):
 m=masks(mode);print(mode,{k:int(v[0].sum()) for k,v in m.items()},file=sys.stderr)
 for p in sorted(root.glob('timeline-*-'+mode+'.json')):
  if not p.with_name(p.name.replace('timeline-','sample-chromium-')).exists(): continue
  a=process(p,m);trials.append(a)
  print(mode,a['trial'],a['delay'],[v and (v['previous_ms'],v['witness_ms']) for v in a['find'].values()],a['responses'],len(a['worker_callbacks_before_both']),a['similarity'],file=sys.stderr)
print(json.dumps(trials,indent=2))
