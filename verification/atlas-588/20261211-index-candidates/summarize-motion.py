import hashlib,json,sys
from pathlib import Path
root=Path(sys.argv[1]); rows=[]
for arm in ('baseline1','numeric1','numeric2','baseline2'):
 d=root/arm
 for p in sorted(d.glob('sample-*.json')):
  x=json.loads(p.read_text()); e=x['observation']; frames=e['trace']['frames']; gs=[b-a for a,b in zip(frames,frames[1:])]
  assert x['errors']==[] and e['object']=='https://www.openstreetmap.org/node/11329319854'
  data=[]
  for m in x['milestones']:
   phase=m['name'];requests=[(v[1]+v[2],v[5]) for v in x['ledger'] if v[0]==phase];state=m['settled']; t=state['now']
   gap=[g for g,b in zip(gs,frames[1:]) if m['begin']<=b<=t]
   shape=state['flat'] if x['mode']=='canvas' else state['web']
   data.append(dict(name=phase,rail=shape['rail'],station=shape['station'],requests=len(requests),bytes=sum(v for k,v in requests),max_callback_ms=round(max(gap),2) if gap else None))
  assert len(data)==12
  rows.append(dict(variant=arm[:-1],run=arm,renderer=x['mode'],messages=x['errors'],object=e['object'],raw_sample_sha256=x.get('raw_sample_sha256') or hashlib.sha256(p.read_bytes()).hexdigest(),phases=data))
assert len(rows)==8
print(json.dumps(rows,indent=2))
