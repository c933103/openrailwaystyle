import hashlib,json,re,sys,statistics,math
from pathlib import Path
from PIL import Image
source,target=map(Path,sys.argv[1:3])
def sha(b):return hashlib.sha256(b).hexdigest()
def p95(v):return round(sorted(v)[max(0,math.ceil(.95*len(v))-1)],2) if v else None
for p in sorted(source.glob('[1-8]-*/sample-firefox-0-canvas.json')):
 ident=p.parent.name
 x=json.loads(p.read_text()); e=x['observation']; trace=e['trace']
 assert x['browser']=='157.0' and x['engine']=='firefox' and x['mode']=='canvas' and len(x['milestones'])==12
 assert not x['errors'] and e['object']=='https://www.openstreetmap.org/node/11329319854'
 assert all(s['settled']['web'] is None and s['settled']['flat'] for s in x['milestones'])
 frames=trace['frames']; gaps=[b-a for a,b in zip(frames,frames[1:])]
 submits=trace['submits']
 first=next(v['t'] for v in submits if v['rail'] and v['station'])
 stages=[s['duration'] for s in e['stages'] if s['name']=='atlas-stage:han-cold-index' and s['detail']=={'key':'zones'}]
 assert len(stages)==1
 rows=[]
 for s in x['milestones']:
  name=s['name']; f=s['settled']['flat']; end=s['settled']['now']; start=s['begin']
  pairs=sorted([v[1]+v[2],v[5]] for v in x['ledger'] if v[0]==name)
  gs=[dt for timestamp,dt in zip(frames[1:],gaps) if start<=timestamp<=end]
  assert f['rail']>0 and f['station']>0
  with Image.open(p.parent/f'canvas-0-{name}.png') as im:
   a=im.convert('RGBA'); pix=sha(a.tobytes()); img_size=a.size
  rows.append(dict(phase=name,rail=f['rail'],station=f['station'],text=f['text'],fragment=s['settled']['fragment'],
     image_size=img_size,pixels_sha256=pix,requests=len(pairs),bytes=sum(b for _,b in pairs),requests_sha256=sha(json.dumps(pairs).encode()),
     frames=len(gs),p95_callback_interval_ms=p95(gs),worst_callback_interval_ms=round(max(gs),2) if gs else None))
 (target/(ident+'.json')).write_text(json.dumps(dict(run=ident,variant=ident.split('-')[1],browser=x['browser'],
    exact_station=e['object'],fixture=x['fixture'],errors=x['errors'],sample_sha256=sha(p.read_bytes()),index_ms=stages[0],
    first_both_submission_ms=first,next_animation_callback_ms=next((v for v in frames if v>first),None),phases=rows),indent=2)+'\n')
