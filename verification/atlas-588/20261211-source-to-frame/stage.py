import collections,json,statistics,sys
from pathlib import Path
root,supply=Path(sys.argv[1]),Path(sys.argv[2])
timings={x['trial']:x for x in json.loads(supply.read_text())}
output={}
for p in sorted(root.glob('sample-chromium-*.json')):
 a=json.loads(p.read_text());name=p.name.replace('sample-chromium-','timeline-');tr=timings[name]
 raw=json.loads((root/name).read_text())['traceEvents']
 nav=next(x for x in raw if x['name']=='navigationStart')
 anchor=next(x for x in raw if x['name']=='atlas-profile:init-anchor' and x['ph']=='I')
 profile_a=a['anchor']; offset=(anchor['ts']-nav['ts'])/1000-profile_a
 assert abs(profile_a-anchor['args']['data']['startTime'])<.001
 station=collections.Counter((s['detail']['candidate'],s['detail']['underzoom']) for s in a['stages'] if s['name']=='atlas-stage:station-await-response')
 print(name,'clock alignment',round(offset,3),list(station.items()),file=sys.stderr)
 by={}
 stages=collections.defaultdict(list)
 event_pairs=[]
 for s in a['stages']:
  n=s['name'].removeprefix('atlas-stage:');lo=s['startTime']+offset;hi=lo+s['duration'];v=s['detail']
  stages[n].append((lo,hi,v))
  if n=='station-await-response':
   from urllib.parse import urlsplit
   url=urlsplit(v.get('physical') or '');pkey=url.path+(('?'+url.query) if url.query else '')
   hits=[r for r in tr['requests'] if r['path']==pkey and r['finish_ms'] is not None]
   f=hits[0] if len(hits)==1 else None
   intervals=sorted((max(f['finish_ms'],(q['ts']-nav['ts'])/1000),min(hi,(q['ts']+q.get('dur',0)-nav['ts'])/1000)) for q in raw
     if f and q['name']=='RunMicrotasks' and q['pid']==nav['pid'] and q['tid']==nav['tid'] and q['ph']=='X')
   union=0;end=-1
   for x,y in intervals:
    if y>x:union+=max(0,y-max(x,end));end=max(end,y)
   event_pairs.append(dict(microtask_overlap_ms=round(union,2),path=pkey,logical=v['key'],candidate=v['candidate'],request_id=f and f['id'],browser_response_finish_ms=f and f['finish_ms'],resumed_ms=round(hi,2),duration_ms=round(s['duration'],2),finish_to_resume_ms=None if f is None else round(hi-f['finish_ms'],2)))
 for k,v in sorted(stages.items()):
  vv=[hi-lo for lo,hi,_ in v];f=tr['find']['both']['witness_ms'];nb=[(lo,min(f,hi)) for lo,hi,_ in v if lo<f]; total=0;end=-1
  for lo,hi in sorted(nb):
   total+=max(0,hi-max(lo,end));end=max(end,hi)
  by[k]=dict(count=len(vv),min_ms=round(min(vv),2),median_ms=round(statistics.median(vv),2),max_ms=round(max(vv),2),union_on_timeline_before_first_both_ms=round(total,2))
 assert event_pairs and all(x['request_id'] for x in event_pairs),event_pairs
 output[name]=dict(browser=a['browser'],both=tr['find']['both'],anchor_alignment_ms=round(offset,3),stages=by,physical_joins=event_pairs)
 print(name,by,file=sys.stderr)
print(json.dumps(output,indent=2))
