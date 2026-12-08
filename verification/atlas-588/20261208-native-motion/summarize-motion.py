import sys,json,statistics,math
from pathlib import Path
groups=[]
for fn in sys.argv[1:]:
 p=Path(fn)
 raw=p.read_bytes()
 x=json.loads(raw)
 out={'name':p.name,'browser':x['result'][0]['browser'],'archiveSha256':__import__('hashlib').sha256(raw).hexdigest(),'cases':[]}
 for r in x['result']:
  cold=r['stage']=='native-cold'
  rows=[m for m in x['motions'] if all(r[k]==m[k] for k in ('renderer','viewport','repeat','stage'))]
  core=r['requests']
  out['cases'].append({'renderer':r['renderer'],'viewport':r['viewport'],'repeat':r['repeat'],'stage':r['stage'],'styleVersion':r['snapshot']['appVersion'],'initial':{'originRequests':len(core),'cacheHits':sum(a['cache'] or a['fromDisk'] for a in r['net']),'railAndStation':r['snapshot']['paint']['rail'] is not None and r['snapshot']['paint']['station'] is not None,'roiHash':r['roiHash'],'railInk':r['railInk']},'motion':[dict(m) for m in rows]})
 for c in out['cases']:
  init=c['initial']
  print(out['name'],c['renderer'],c['viewport']['width'],c['repeat'],c['stage'],init['originRequests'],str(init['cacheHits']),[(m['label'],m['fixtureProvider']['requestCount'],sum(r.get('browserCache',False) or r.get('diskCache',False) for r in m.get('browserTiles',[])),len(m.get('browserTiles',[])),{'/'.join(p.split('/')[:2]) for p in m['fixtureProvider']['paths']} if m['label'] in ('detail-plus-one','threshold-zoom') else '',m['sample'].get('readout')) for m in c['motion']],file=sys.stderr)
 groups.append(out)
print(json.dumps(groups,indent=2))
