import json,sys,statistics,collections,re
from pathlib import Path
from urllib.parse import urlsplit
root=Path(sys.argv[1]); supply=Path(sys.argv[2])
tmap={x["trial"]:x for x in json.loads(supply.read_text())}
def clean(x):return round(x,2)
def pkey(url):
 u=urlsplit(url);return u.path+('?'+u.query if u.query else '')
def percentile(values,p):
 vals=sorted(values);return clean(vals[round((len(vals)-1)*p)]) if vals else None
out=[]
for fn in sorted(root.glob("sample-chromium-*.json")):
 n=fn.name.removeprefix("sample-chromium-")
 a=json.loads(fn.read_text())
 tr=tmap["timeline-"+n]
 assert tr['find']['both'], n
 ev=json.loads((root/("timeline-"+n)).read_text())['traceEvents']
 nav=next(e for e in ev if e['name']=='navigationStart' and '?mode=infrastructure&' in e['args']['data']['documentLoaderURL'])
 origin=nav['ts']
 mark=next(e for e in ev if e['name']=='atlas-profile:init-anchor' and e['ph']=='I')
 ob=a.get('observation',{})
 stages=a['stages'] if 'stages' in a else ob['stages']
 anchor=a['anchor'] if 'anchor' in a else ob['trace']['anchor']
 assert abs(anchor-mark['args']['data']['startTime']) < .001
 offset=(mark['ts']-origin)/1000-anchor
 timings=collections.defaultdict(dict)
 for s in stages:
  if not s['name'].startswith('atlas-stage:pool-'):continue
  if s['detail']['attempt']!=0:continue
  k=pkey(s['detail']['key']); stage=s['name'].removeprefix('atlas-stage:pool-')
  assert stage not in timings[k], (k,stage)
  timings[k][stage]=[s['startTime']+offset,s['duration'],s['detail']]
 cpu=json.loads((root/("cpu-"+n)).read_text())
 assert -5e6 < cpu['startTime']-origin < 1e5 and 0 < cpu['endTime']-origin < 20e6
 nodes={v['id']:v for v in cpu['nodes']};parent={c:v['id'] for v in cpu['nodes'] for c in v.get('children',[])}
 sstamp=cpu['startTime']; samples=[]
 for sid,delta in zip(cpu['samples'],cpu['timeDeltas'],strict=True):
  sstamp+=delta
  samples.append(((sstamp-origin)/1000,sid))
 def stack(sid):
  out=[]
  while sid in nodes:
   f=nodes[sid]['callFrame']; fname=f['functionName'] or '(anonymous)';url=urlsplit(f['url']).path.split('/')[-1]
   if f['url'].startswith('blob:'): url='map-worker-blob'
   out.append((fname,url,f['lineNumber']+1))
   sid=parent.get(sid)
  return out
 joins=[]
 for r in tr['requests']:
  key=r['path']; v=timings.get(key,{})
  if r['finish_ms'] is None or not all(g in v for g in ('admission','body','body-to-validation','validation','cache-and-resolve')):continue
  body=v['body']; last=v['cache-and-resolve'];rf=r['finish_ms']
  if r['family']!='station' or not re.search(r'/15/\d+/\d+\?lang=en$',key):continue
  hr=body[0]+body[1];rr=last[0]+last[1]
  overlapping=sorted((max(rf,(e['ts']-origin)/1000),min(rr,(e['ts']+e.get('dur',0)-origin)/1000)) for e in ev if e['name']=='RunMicrotasks' and e['pid']==nav['pid'] and e['tid']==nav['tid'])
  um=0;end=-1
  for lo,hi in overlapping:
   if hi>lo:um+=max(0,hi-max(end,lo));end=max(hi,end)
  fs=collections.Counter(tuple(stack(sid)[:4]) for t,sid in samples if rf<=t<=rr)
  js=collections.Counter((url or fname) for s,count in fs.items() for fname,url,_ in s[:1] for _ in range(count))
  joins.append(dict(key=key,request_id=r['id'],browser_finish_ms=rf,admission_ms=clean(v['admission'][1]),body_total_ms=clean(body[1]),finish_to_body_ms=clean(hr-rf),body_to_validation_ms=clean(v['body-to-validation'][1]),validated=v['validation'][2]['validated'],validation_ms=clean(v['validation'][1]),cache_resolution_ms=clean(last[1]),finish_to_resolution_ms=clean(rr-rf),microtask_overlap_ms=clean(um),cpu_leaf=js,cpu_stacks=[(s,c) for s,c in fs.most_common(12)]))
 assert len(joins)==4,(fn.name,len(joins),list(timings)[:8])
 phases={pr:{'count':len(vv),'max_ms':percentile(vv,1),'p50_ms':percentile(vv,.5),'p90_ms':percentile(vv,.9)} for pr in ['admission','body','body-to-validation','validation','cache-and-resolve'] for vv in [[v[pr][1] for v in timings.values() if pr in v]]}
 out.append(dict(trial=n,mode=a['mode'],provider_payloads=tr['payloads'],same_frame=tr['find']['both'],similarity=tr['similarity'],phases=phases,joins=joins,anchored_cpu_samples=len(samples)))
print(json.dumps(out,indent=2))
