#!/usr/bin/env python3
import glob,json,sys
from pathlib import Path
from PIL import Image
import numpy as np
ROOT=Path(__file__).parent
def pixel(p):
 im=np.array(Image.open(p).convert('RGB'))
 r,g,b=[im[:,:,i].astype(int) for i in range(3)];mask=(r<100)&(g>50)&(g<175)&(b>120)&(b>g+30)
 mask[:100]=False;mask[540:]=False;mask[:,:150]=False;mask[:,820:]=False
 rows=mask.sum(1);keep=mask.copy();keep[rows>20]=False
 spans=[]
 for x in range(150,820):
  y=np.flatnonzero(keep[:,x])
  if len(y)>8 and y[-1]-y[0]>=25:spans.append((x,len(y),y[0],y[-1]))
 assert spans,p
 w=np.array(spans);return {'dx':float(np.average(w[:,0],weights=w[:,1])-450),'yMin':int(w[:,2].min()),'yMax':int(w[:,3].max()),'xMin':int(w[0,0]),'xMax':int(w[-1,0])}
def inp(p):return json.loads(p.read_text())
result={'static':[],'scope':[],'real':[],'movement':[],'prePadding':[]}
for folder,anchors in [(ROOT,['top','bottom','left','right']),(ROOT/'zoom10',['left','right'])]:
 for anchor in anchors:
  for scene in ['prefix','suffix']:
   a={}
   for arm in ['stock','candidate']:
    f=folder/f'plain-{arm}-{anchor}-{scene}.png'
    a[arm]=pixel(f);j=inp(f.with_suffix('.json'))
    point=j['records'][0]['rendered'][0]['point']; assert abs(point['x']-450)<1e-6 and abs(point['y']-300)<1e-6
    assert not j['errors']
    assert j['records'][0]['sourceNames'][0]['atlas_name']==j['records'][0]['sourceNames'][0]['name']
    if arm=='candidate':assert j['layouts']
   assert abs(a['stock']['dx'])>35,(folder,anchor,scene,a)
   assert abs(a['candidate']['dx'])<1.0,(folder,anchor,scene,a)
   result['static'].append({'zoom':10.2 if folder.name=='zoom10' else 12.8,'anchor':anchor,'scene':scene,**a})
 for anchor in anchors:
  v=[x['candidate'] for x in result['static'] if x['anchor']==anchor and x['zoom']==(10.2 if folder.name=='zoom10' else 12.8)]
  assert len(v)==2 and abs(v[0]['dx']-v[1]['dx'])<.2 and abs(v[0]['yMin']-v[1]['yMin'])<=1 and abs(v[0]['yMax']-v[1]['yMax'])<=1,(folder,anchor,v)
for anchor in ['left','right']:
 for scene in ['prefix','suffix']:
  a=pixel(ROOT/'pre-padding-correction'/f'plain-candidate-{anchor}-{scene}.png')
  assert 3<abs(a['dx'])<6
  result['prePadding'].append({'anchor':anchor,'scene':scene,**a})
for scene in ['untyped','ordinary','split']:
 p=ROOT/f'plain-stock-all-{scene}'
 q=ROOT/f'plain-candidate-all-{scene}'
 a=np.array(Image.open(p.with_suffix('.png')))[150:520,160:800]
 b=np.array(Image.open(q.with_suffix('.png')))[150:520,160:800]
 r,s=inp(p.with_suffix('.json')),inp(q.with_suffix('.json'))
 changed=int(np.count_nonzero(np.any(a!=b,axis=-1)))
 assert changed==0 and r['records']==s['records'] and not s['layouts']
 result['scope'].append({'scene':scene,'changedPixels':changed,'queryEqual':True,'qualified':False})
for scene in ['way','relation']:
 d=inp(ROOT/f'plain-candidate-all-{scene}.json')
 assert d['layouts'] and d['records'][0]['rendered'][0]['id'].startswith(scene+'-')
 result['scope'].append({'scene':scene,'qualified':True,'originalTypedIdentity':d['records'][0]['rendered'][0]['id']})
for a,b,z in [(ROOT/'production-probe.json',ROOT/'plain-candidate-all-real.json',12.8),(ROOT/'zoom10/plain-stock-all-real.json',ROOT/'zoom10/plain-candidate-all-real.json',10.2)]:
 p,q=inp(a),inp(b)
 ids=lambda d:sorted(x['id'] for x in d['records'][0]['rendered'])
 assert ids(p)==ids(q) and q['layouts']
 assert all(len(x['sections'])==1 and x['featureType']=='Point' and x['source']=='stations' for x in p['workerInputs'])
 assert all(x['atlas_name']==x['name'] for x in p['records'][0]['sourceNames']+q['records'][0]['sourceNames'])
 result['real'].append({'zoom':z,'stockIds':ids(p),'candidateIds':ids(q),'inputSource':p['workerInputs'][0]['source'],'plainSections':1})
for arm in ['stock','candidate']:
 d=inp(ROOT/f'plain-{arm}-all-one-real.json');m=d['records'][1]['movement'];assert any(x['moving'] for x in m)
 p=[]
 for projection in sorted({x['projection'] for x in m}):
  v=[x for x in m if x['projection']==projection and x['rendered']]
  dx=[x['dx'] for x in v if x['dx'] is not None]
  assert dx and any(x['moving'] for x in v)
  p.append({'projection':projection,'queried':len(v),'nativeMeasured':len(dx),'queryNoBlue':sum(x['blue']==0 for x in v),'dxMin':min(dx),'dxMax':max(dx),'absP95':sorted(map(abs,dx))[int(.95*(len(dx)-1))]})
  if arm=='stock':assert min(map(abs,dx))>30
  else:assert max(map(abs,dx))<2
 result['movement'].append({'arm':arm,'frames':len(m),'moving':sum(x['moving'] for x in m),'pitchMax':max(x['pitch'] for x in m),'projections':p})
(ROOT/'checks.json').write_text(json.dumps(result,indent=2)+'\n')
print('PASS 12 stock-vs-candidate prefix/suffix comparisons, all candidate |x| <1px; stock >35px')
print('PASS earlier 4 uncorrected left/right residuals 3–6px, explain padding')
print('PASS 3 excluded controls pixel/query unchanged, typed way/relation positive')
print('PASS real historic label IDs equal across two zoom levels; plain source section verified')
print('PASS actual render-frame motion/projection: all measured candidate |dx|<2px; stock >30px; blank samples retained, not parity')
