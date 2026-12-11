from pathlib import Path
import base64, collections, io, json, statistics, sys
import numpy as np
from PIL import Image
ROOT=Path(sys.argv[1] if len(sys.argv)>1 else '.')
def read(p):
 a=json.loads(p.read_text())['traceEvents']
 phase={t['name'].split(':')[-1]:t['ts'] for t in a if t['name'].startswith('atlas-profile:')}
 nav=next(t for t in a if t['name']=='navigationStart' and '?mode=infrastructure&' in t['args'].get('data',{}).get('documentLoaderURL',''))
 start=nav['ts']
 main=(nav['pid'],nav['tid'])
 shots=sorted((t for t in a if t['name']=='Screenshot' and start<=t['args']['expected_display_time']<phase.get('fractional',10**30)),key=lambda t:(t['args']['expected_display_time'],t['args']['frame_sequence']))
 assert shots
 return a,phase,shots,start,main
def bitmap(shot):
 return np.asarray(Image.open(io.BytesIO(base64.b64decode(shot['args']['snapshot']))).convert('RGB'),dtype=np.int16)
def diff(x,y):
 return abs(x-y).max(axis=2)
def pilot(mode):
 pick=lambda group: next((ROOT/group).glob('timeline-*-'+mode+'.json'))
 final=lambda group: bitmap(read(pick(group))[2][-1])
 blank,rails,stations,full=map(final,['only-blank','only-tracks','only-stations','abbb'])
 roi=np.zeros(blank.shape[:2],dtype=bool);roi[20:296,185:456]=True
 # Mutually exclusive feature fingerprints. Both isolated passes, full map
 # and empty map must agree locally. Excludes control UI, basemap, warnings.
 signatures={}
 for k,feature,other in [('rail',rails,stations),('station',stations,rails)]:
  mask=roi & (diff(feature,blank)>=65)&(diff(other,blank)<=15)&(diff(full,feature)<=27)&(diff(full,blank)>=55)
  assert mask.sum()>=20,(mode,k,int(mask.sum()))
  signatures[k]=(mask,full[mask],blank[mask])
 for typ,data in [('blank',blank),('only rail',rails),('only station',stations),('full',full)]:
  print('control',mode,typ,{k:round(score(data,sig),3) for k,sig in signatures.items()},file=sys.stderr)
 return signatures
def score(img,sig):
 mask,full,blank=sig; chunk=img[mask]
 return float(np.mean(abs(chunk-full).max(axis=1)+15 < abs(chunk-blank).max(axis=1)))
def metrics(path,sigs):
 a,phase,shots,start,main=read(path)
 timestamps=lambda t: (t-start)/1000
 imgs=[(timestamps(t['ts']),timestamps(t['args']['expected_display_time']),[score(bitmap(t),sig) for sig in sigs.values()]) for t in shots]
 # Monotonic threshold must be crossed for both; do not treat draw commands as paint.
 criteria=((.25,0), (0,.25),(.25,.25),(.8,.8))
 crossings={}
 for what, v in zip(['rail','station','both','mostly-settled'],criteria):
  i=next((i for i,(_,_,scores) in enumerate(imgs) if all(p>=q for p,q in zip(scores,v))),None)
  crossings[what]=None if i is None else {'last_frame_below_expected_ms':round(imgs[i-1][1],2) if i else None,'first_captured_at_or_above_ms':round(imgs[i][0],2),'expected_display_ms':round(imgs[i][1],2),'scores':list(map(lambda x:round(x,3),imgs[i][2]))}
 run=(crossings['both'] or {}).get('expected_display_ms',timestamps(shots[-1]['args']['expected_display_time']));cut=start+1000*run
 schedules={t['args']['data']['traceId']:t for t in a if t['name']=='SchedulePostMessage' and 'traceId'in t['args'].get('data',{})}
 # Tag the track count worker by the exact delivered bundled script, then
 # associate task start/return with actual browser message trace IDs.
 workerf=[t for t in a if t['name']=='FunctionCall' and t['ph']=='X' and '/vendor/track-worker.js?' in t['args'].get('data',{}).get('url','') and t['ts']>=start]
 track=[]
 for t in workerf:
  worker=(t['pid'],t['tid']);lo=t['ts'];hi=lo+t['dur']
  invoke=[h for h in a if h['name']=='HandlePostMessage' and (h['pid'],h['tid'])==worker and h['ts']<=lo and h['ts']+h.get('dur',0)>=hi]
  outgoing=[s for s in schedules.values() if (s['pid'],s['tid'])==worker and lo<=s['ts']<=hi]
  def flow(x):
   y=x['args']['data']['traceId']
   z=schedules.get(y)
   return [y,round((x['ts']-z['ts'])/1000,2)] if z else [y,None]
  track.append({'start_ms':round(timestamps(lo),2),'end_ms':round(timestamps(hi),2),'wall_ms':round(t['dur']/1000,2),'thread_ms':round(t.get('tdur',0)/1000,2),'inbound':list(map(flow,invoke)),'response_trace_ids':[s['args']['data']['traceId'] for s in outgoing]})
 req={t['args']['data']['requestId']:t['args']['data']['url'] for t in a if t['name']=='ResourceSendRequest' and 'url'in t['args'].get('data',{})}
 responses=[(t,req.get(t['args']['data'].get('requestId'),'').split('?')[0]) for t in a if t['name']=='ResourceFinish' and t['ts']>=start]
 def stage(xs):
  return [round(fn(timestamps(x['ts']) for x in xs),2) for fn in [min,max]] if xs else []
 engine=[t for t in a if t['name']=='DrawFrame' and t['pid']==main[0]]
 stageevents={}
 for name,mark in phase.items():
  if name in ['domcontentloaded-seen','init-anchor']:continue
  stop=min((m for m in phase.values() if m>mark),default=mark+400000)
  ev=[t for t in engine if mark<=t['ts']<stop]
  inputevents=[t for t in a if t['name']=='EventDispatch' and t['args'].get('data',{}).get('type') in ['pointermove','wheel'] and mark<=t['ts']<stop and (t['pid'],t['tid'])==main]
  gaps=[(b['ts']-a['ts'])/1000 for a,b in zip(ev,ev[1:])]
  stageevents[name]={'draw_events':len(ev),'continuous_input_dispatches':len(inputevents),'max_engine_draw_interval_ms':round(max(gaps),2) if gaps else None}
 return {'sample':path.name,'arm':json.loads(path.with_name(path.name.replace('timeline-','sample-chromium-')).read_text()).get('arm','on'),'screenshots_before_fractional':len(shots),'crossings':crossings,'final_similarity':imgs[-1][2], 'track_count_worker':track,'track_handlers_start_before_both':sum(t['start_ms']<run for t in track) if crossings['both'] else None,'track_handlers_finish_before_both':sum(t['end_ms']<run for t in track) if crossings['both'] else None,'style_resource_finish_ms':stage([t for t,url in responses if url.endswith('world.style.json')]),'orm_finish_ms':stage([t for t,url in responses if 'openrailwaymap.app/' in url and ('railway_line_high' in url or 'standard_railway_text_stations' in url)]),'motion_engine_draw_samples':stageevents}
results={}
for mode in ['canvas','webgl']:
 sigs=pilot(mode)
 tests={}
 for d in ['trace','abbb','ablation']:
  tests[d]=[metrics(p,sigs) for p in sorted((ROOT/d).glob('timeline-*-'+mode+'.json')) if (p.parent/p.name.replace('timeline-','sample-chromium-')).is_file()]
 results[mode]={'mask_pixels':{k:int(s[0].sum())for k,s in sigs.items()},'trials':tests}
print(json.dumps(results,indent=2))
