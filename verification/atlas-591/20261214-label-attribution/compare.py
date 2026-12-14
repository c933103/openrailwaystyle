import json,math,statistics as st,gzip,hashlib
from pathlib import Path
names=(
'trace-mobile','exact-mobile',
'optimized-matched-mobile','trace-matched-mobile',
'rev-trace-matched-mobile','rev-optimized-matched-mobile','exact-matched-mobile')
def load(name):
 p=Path(name+'.json.gz')
 return json.loads(gzip.decompress(p.read_bytes()) if p.exists() else Path(name+'.json').read_bytes())
def nearest(a,q):return sorted(a)[math.ceil(len(a)*q)-1]
def key(f):return hashlib.sha256(json.dumps(f['positions'],separators=(',',':'),ensure_ascii=False).encode()).hexdigest()
def encode(frames):return sorted({key(f) for f in frames})
def stats(name,frame):
 frames=frame['paint']; output={}
 for k in ['callback']+list(frames[0]['phaseTimes'] or {}):
  arr=[f['ms'] if k=='callback' else f['phaseTimes'][k] for f in frames]
  output[k]=[round(st.median(arr),2),round(nearest(arr,.95),2)]
 return {'n':len(frames),'targets_present':sum('AlphaMarker' in f['names'] and 'PeerMarker' in f['names'] for f in frames),
     'positions':encode(frames),'median_p95':output}
results={name:{'contexts':[stats(name,run['pending']) for run in load(name)['runs']],
 'sha':load(name)['sha'],'pending_visuals':[r['visual'] for r in load(name)['runs'] if 'visual' in r]} for name in names}
phases=['pre','pending','post']
untraced_exact=load('exact-mobile')
traced_exact=load('trace-mobile')
agreement={}
for p in phases:
 af={key(f) for r in untraced_exact['runs'] for f in r[p]['paint']}
 bf={key(f) for r in traced_exact['runs'] for f in r[p]['paint']}
 agreement[p]={'untraced':len(af),'traced':len(bf),'common':len(af & bf)}
visual=[v for test in results.values() for v in test['pending_visuals']]
keys={k:len({json.dumps(v[k],ensure_ascii=False) for v in visual}) for k in ('pixel','names','positions','background','hash')}
assert agreement and all(a['untraced']==a['traced']==a['common'] for a in agreement.values())
assert all(x==1 for x in keys.values()),keys
for r in results.values():
 assert all(c['targets_present']==c['n'] for c in r['contexts'])
 result=r['contexts'][0]['median_p95'];r['arm_median_p95']={k:[round(st.median([c['median_p95'][k][i] for c in r['contexts']]),2) for i in [0,1]] for k in result}
print(json.dumps({'same_painted_text_coordinates':agreement,
 'pending_visual_match':{'samples':len(visual),'distinct_per_field':keys,'sha256_png_data_url':visual[0]['pixel'],'names':visual[0]['names'],'background':visual[0]['background']},
 'results':{n:{k:v for k,v in r.items() if k!='pending_visuals'} for n,r in results.items()}},indent=2))
