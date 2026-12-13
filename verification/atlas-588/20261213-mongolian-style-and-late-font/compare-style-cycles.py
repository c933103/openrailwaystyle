from pathlib import Path
from statistics import median
from itertools import groupby
from PIL import Image, ImageChops
import hashlib,json,sys
root=Path(sys.argv[1])
expected=['cold','stable-infrastructure','speed','infrastructure-return']
def pngdiff(a,b):
  left,right=Image.open(a).convert('RGB'),Image.open(b).convert('RGB')
  assert left.size==right.size
  return sum(px!=(0,0,0) for px in ImageChops.difference(left,right).getdata())
def img(p,phase):
  return p/('webgl-0-'+phase+'.png')
rows=[]
for path in sorted(root.glob('rep-*/sample*.json'),key=lambda p:int(p.parent.name.split('-')[1])):
  s=json.loads(path.read_text()); f=path.parent
  assert s['errors']==[],(f,s['errors'])
  ms=s['milestones'];assert [m['name'] for m in ms]==expected
  record={'folder':f.name,'arm':s['arm'],'density':s['density'],'engine':s['engine'],'browser':s['browser'],'samples':[]}
  for m in ms:
    w=m['settled']['web']; assert w['station']>0;assert w['tilesLoaded'] and not w['isMoving']
    if m['name']!='speed': assert w['rail']>0,(f,m)
    record['samples'].append({'phase':m['name'],'zoom':w['zoom'],'centre':w['centre'],'nameCount':len(w['labels']),'nameSet':sorted({x[1] for x in w['labels']}),'railQueryInInfrastructure':w['rail'],'stations':w['station'],'imageSha256':hashlib.sha256(img(f,m['name']).read_bytes()).hexdigest()})
  record['initialLabelPollMs']=ms[0]['first']['now']
  record['tiles']=sorted([x[0],x[1],x[2],x[-1]] for x in s['ledger'])
  record['generated']=s['kernelLog'];record['fontSlices']=s['fontSlices']
  record['initialToReturnedPixelDiff']=pngdiff(img(f,expected[1]),img(f,expected[-1]))
  rows.append(record)
assert len(rows)==11,len(rows)
normal=[x for x in rows if x['folder'].endswith(('dense','sparse'))]
groups={}
for d in ['dense','sparse','delay']:
  relevant=[x for x in rows if x['folder'].endswith(d)]
  assert len(relevant)==(2 if d=='delay' else 4)
  a=relevant[0]
  comparisons=[]
  for b in relevant[1:]:
    for pa,pb in zip(a['samples'],b['samples']):
      assert [pa[k] for k in ['zoom','centre','nameCount','nameSet','stations']]==[pb[k] for k in ['zoom','centre','nameCount','nameSet','stations']],(d,b['folder'],pa,pb)
    assert b['tiles']==a['tiles'],(d,b['folder'])
    comparisons.append({'run':b['folder'],'diff':{phase:pngdiff(img(root/a['folder'],phase),img(root/b['folder'],phase)) for phase in expected}})
  times={arm:[g[2] for x in relevant if x['arm']==arm for g in x['generated'] if g[0]=='generate' and g[1]==983040 and g[4]==134281] for arm in ['before','after']}
  groups[d]={'base':a['folder'],'timesMs':times,'medianMs':{k:median(v) if v else None for k,v in times.items()},'comparisons':comparisons}
control=next(x for x in rows if x['folder'].endswith('control'))
assert all(x['nameCount']==0 for x in control['samples'])
base=next(x for x in normal if x['density']=='dense')
controlDiff={phase:pngdiff(img(root/base['folder'],phase),img(root/control['folder'],phase)) for phase in expected}
assert all(n>0 for n in controlDiff.values()),controlDiff
print(json.dumps({'runs':rows,'sameStateControls':groups,'noNamePixelDiff':controlDiff},ensure_ascii=False,indent=2))
