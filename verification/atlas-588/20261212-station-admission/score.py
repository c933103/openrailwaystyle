from pathlib import Path
import argparse,hashlib,json,collections,statistics
from PIL import Image
q=argparse.ArgumentParser();q.add_argument('directory',type=Path);a=q.parse_args()
def rd(v):return round(v,2) if v is not None else None
def sign(p):return hashlib.sha256(Image.open(p).convert('RGBA').tobytes()).hexdigest()
def q95(x):return sorted(x)[int((len(x)-1)*.95)] if x else None
rows=[]
for p in sorted(a.directory.glob('*/*sample-chromium*')):
 r=json.loads(p.read_text())
 d=r['observation']['admission']; stages={}
 for key, prefix in [('station','standard_railway_text_stations'),('rail','railway_line_high')]:
  def ev(tag):
   return [e for e in d if e[1]==tag and (('/'+prefix) in e[2]) and '/15/' in e[2]]
  get,send,done=[ev(x) for x in ['pool-request','pool-send','pool-bytes']]
  g,s,b=[seq[0] if seq else None for seq in (get,send,done)]
  if not(g and s and b):continue
  # Measure matching per-URL lifecycle; first byte event can belong to another tile.
  by_get={}
  for t,k,u,v in get:by_get.setdefault(u,t)
  by_send={u:t for t,k,u,v in send}
  for_url=[by_send[u]-t for u,t in by_get.items() if u in by_send]
  stages[key]=dict(first_request=rd(g[0]), first_send=rd(s[0]), first_complete=rd(b[0]),
    first_any_queue=rd(s[0]-g[0]), origin_active_when_first_requested=g[3]['originActive'],
    requested=len(get), sent=len(send), completed=len(done), median_matching_queue=rd(statistics.median(for_url)))
 first=r['milestones'][0]['first']['now']; frame=r['observation']['trace']['frames']
 before=[t for t in frame if t<first]; intervals=[b-a for a,b in zip(before,before[1:])]
 req={}
 for name in ['cold','pan-out','pan-return','wheel-zoom','threshold-up','threshold-back']:
  req[name]=collections.Counter(x[1].split('/')[1].split(',')[0] for x in r['ledger'] if x[0]==name)
 screen={f.stem.split('-',2)[2]:sign(f) for f in sorted(p.parent.glob(r['mode']+'-*.png'))}
 final=[{'phase': m['name'], 'camera': (dict(centre=m['settled']['web']['centre'],zoom=m['settled']['web']['zoom'])
              if m['settled']['web'] else next((json.loads(v) for k,v in m['settled']['saved'] if k=='atlas_view'), None)),
   'rail': (m['settled']['web'] or m['settled']['flat'] or {}).get('rail'),
   'station': (m['settled']['web'] or m['settled']['flat'] or {}).get('station'),
   'labels': (m['settled']['web'] or {}).get('labels')} for m in r['milestones']]
 rows.append(dict(run=p.parent.name,mode=r['mode'],arm=r['arm'],engine=r['browser'],
  requests=len(r['ledger']),bytes=sum(x[5] for x in r['ledger']),provider_routes=sorted([x[0],x[1],x[2],x[5]] for x in r['ledger']),
  per_phase=req,images_rgba=screen,first_geometry_poll=rd(first), startup_frame_p95=rd(q95(intervals)),
  stages=stages,visible=final,inspector=r['observation'].get('object'),errors=r['errors']))
print(json.dumps(rows,indent=2,ensure_ascii=False))
