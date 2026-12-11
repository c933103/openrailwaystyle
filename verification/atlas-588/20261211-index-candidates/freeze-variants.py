import hashlib,json,sys
from pathlib import Path
out,root,controls=(Path(x) for x in sys.argv[1:])
h={}
def read(p):return json.loads(p.read_text())
def put(p,v):p.parent.mkdir(parents=True,exist_ok=True);p.write_text(json.dumps(v,separators=(',',':'))+'\n')
def sha(p):
 with p.open('rb') as fd:return hashlib.file_digest(fd,'sha256').hexdigest()
for g in ('only-blank','only-tracks','only-stations','abbb'):
 for renderer in ('canvas','webgl'):
  p=next((controls/g).glob('timeline-*-'+renderer+'.json'))
  f=max((e for e in read(p)['traceEvents'] if e['name']=='Screenshot'),key=lambda e:(e['args']['expected_display_time'],e['args']['frame_sequence']))
  k=Path('controls')/g/p.name;put(out/k,dict(traceEvents=[f]));h[str(k)]=sha(p)
for arm in ['baseline1','numeric1','prebuilt1','prebuilt2','numeric2','baseline2','compact1','compact2']:
 for p in sorted((root/'paired'/arm).glob('timeline-*.json')):
  f=p.with_name(p.name.replace('timeline-','sample-chromium-'))
  a=read(f);o=a['observation']
  put(out/'paired'/arm/f.name,{k:a[k] for k in ('mode','arm','delayGroup','browser','fixture','errors','ledger','milestones')}|{'stages':[s for s in o['stages'] if s['name']=='atlas-stage:han-cold-index'],'resources':[r for r in o['resources'] if '/tile-labels.js?' in r['name']]})
  ev=read(p)['traceEvents'];d=lambda e:e.get('args',{}).get('data',{})
  ids={d(e).get('requestId') for e in ev if e['name']=='ResourceSendRequest' and d(e).get('url','').startswith('https://openrailwaymap.app/')}
  keep=[e for e in ev if e['name']=='Screenshot' or e['name']=='navigationStart' and '?mode=infrastructure&' in d(e).get('documentLoaderURL','') or e['name'] in ('ResourceSendRequest','ResourceFinish') and d(e).get('requestId') in ids]
  put(out/'paired'/arm/p.name,dict(traceEvents=keep));h[str(Path('paired')/arm/p.name)]=sha(p);h[str(Path('paired')/arm/f.name)]=sha(f)
put(out/'input-sha256.json',h)
