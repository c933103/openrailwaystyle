import json, sys
from pathlib import Path
r=[json.loads(l) for l in Path(sys.argv[1]).read_text().splitlines()]
def station(x):
 t=x['tags'];return t.get('railway') in ('station','halt','tram_stop') or (t.get('public_transport')=='station' and any(t.get(k)=='yes' for k in ('train','subway','light_rail','tram','monorail','funicular')))
ways=[x for x in r if x['type']=='way' and station(x)]
if len(sys.argv)==2:
 print('\n'.join(map(str,sorted({n for x in ways for n in x['nodes']}))));raise SystemExit
d={int(i):(float(x),float(y)) for i,x,y in map(str.split,Path(sys.argv[2]).read_text().splitlines())}
for x in ways:
 assert all(n in d for n in x['nodes']),x['id'];xs,ys=zip(*(d[n] for n in x['nodes']));x['center']={'lon':(min(xs)+max(xs))/2,'lat':(min(ys)+max(ys))/2}
for x in r:print(json.dumps(x,ensure_ascii=False))
