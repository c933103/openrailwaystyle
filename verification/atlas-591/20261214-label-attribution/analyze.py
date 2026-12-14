from pathlib import Path
import json, math, statistics as st, hashlib, sys
def p95(a):return sorted(a)[math.ceil(len(a)*.95)-1]
def hashpos(x):return hashlib.sha256(json.dumps(x,separators=(',',':'), ensure_ascii=False).encode()).hexdigest()
def read(p):
 a=json.loads(p.read_text()); out={}
 for phase in ('pre','pending','settled'):
  runs=[x['post' if phase=='settled' else phase]['paint'] for x in a['runs']]
  keys=['ms']
  if runs[0][0].get('phaseTimes'):
   keys+=list(runs[0][0]['phaseTimes'])
  row={}
  for k in keys:
   series=[[f['ms'] if k=='ms' else f['phaseTimes'][k] for f in r] for r in runs]
   row[k]=[round(st.median([st.median(q) for q in series]),2),round(st.median([p95(q) for q in series]),2)]
  row.update(frames=[len(q) for q in runs],targets_per_run=[sum(bool(f['names']) for f in q) for q in runs],background_range=[min(f['background'] for q in runs for f in q),max(f['background'] for q in runs for f in q)],last_counts=[q[-1]['background'] for q in runs],last_names=[q[-1]['names'] for q in runs],last_placed_digests=[hashpos(q[-1]['positions']) for q in runs],placed_digest_sets=[sorted({hashpos(f['positions']) for f in q}) for q in runs])
  out[phase]=row
 return {'sha':a['sha'],'version':a['version'],'throttle':a['throttle'],'phases':out}
print(json.dumps({Path(fn).stem:read(Path(fn)) for fn in sys.argv[1:]},indent=2,ensure_ascii=False))
