from pathlib import Path
from PIL import Image
import numpy as np,json,re
root=Path(__file__).resolve().parent
def load(name):return json.loads((root/name).read_text())
def xy(c):
 m,v=c['ma'],c['va']
 return [v['x']/v['n']-m['x']/m['n'],v['y']/v['n']-m['y']/m['n']]
def layout(name):
 return [json.loads(x) for x in re.findall(r'ATLAS_PAIR_LAYOUT (\{.*\})',(root/name).read_text())]
old=[xy(load('long-'+side+'.json')[3]['counts']) for side in ['left','right']]
assert abs(old[0][0]-old[1][0])>25,old
static=[]
for side in ['left','right']:
 rows=load('independent-long-'+side+'.json');logs=layout('independent-long-'+side+'.log')
 assert len(rows)==8 and len(logs)==16
 for i in range(0,len(logs),2):
  a,b=logs[i:i+2];assert a['G']==b['G']==42 and a['W']==b['W'] and a['columns']==b['columns']==2,(a,b)
 for i,r in enumerate(rows):
  assert r['pairs'][0]['vertical'] and r['pairs'][0]['horizontal']==(i!=0),r
  assert r['ids']['station-pair-combined-names']==['node-566997277']
  # Weight actual green ink instead of treating minor subpixel antialias hue
  # differences as missing glyphs; ROI encloses both complete native columns.
  a=np.array(Image.open(root/f'adaptive-independent-variants-{side}-{i}.png').convert('RGB'))[280:490,400:455].astype(int)
  w=np.clip(a[:,:,1]-np.maximum(a[:,:,0],a[:,:,2]),0,None);v=np.where(w>20);weights=w[v]
  z=[float(np.average(v[1],weights=weights)),float(np.average(v[0],weights=weights))]
  static.append({'side':side,'case':r['scenario']['name'],'weightedCentroid':z,'ink':int(weights.sum()),'bounds':[int(v[1].min()),int(v[1].max()),int(v[0].min()),int(v[0].max())]})
assert max(x['weightedCentroid'][0] for x in static)-min(x['weightedCentroid'][0] for x in static)<0.2
assert max(x['weightedCentroid'][1] for x in static)-min(x['weightedCentroid'][1] for x in static)<0.2
assert max(x['ink'] for x in static)/min(x['ink'] for x in static)<1.02
palette={'ma':'#e31747','mb':'#ffe00a','va':'#27ff7a','vb':'#00a5d7','ha':'#8053ee','hb':'#ff8500'}
rgb=np.array([[int(v[i:i+2],16) for i in (1,3,5)] for v in palette.values()],dtype=np.int16)
dense=[]
for i,r in enumerate(load('independent-dense.json')):
 a=np.array(Image.open(root/f'adaptive-independent-{i}.png').convert('RGB'))[100:460,180:720].astype(np.int16)
 best=np.full(a.shape[:2],-1);distance=np.full(a.shape[:2],34**2,dtype=np.int32)
 for j,col in enumerate(rgb):
  d=np.sum((a-col).astype(np.int32)**2,axis=2);win=d<distance;best[win]=j;distance[win]=d[win]
 stats={k:int((best==j).sum()) for j,k in enumerate(palette)}
 for k in 'ab':
  if not r['scenario'].get(k):continue
  assert stats['m'+k]>=8
  v,h=stats['v'+k]>=20,stats['h'+k]>=20;ident='node-'+str(566997277+(k=='b'))
  assert v==h and (v or h)==(ident in r['ids']['station-pair-combined-names'])
  dense.append([ident,v,h])
assert len(dense)==20 and sum(x[1] and x[2] for x in dense)==15
motion=load('independent-frame-motion-long.json')[1]['inFlight'];motion_cr=[]
for f in motion:
 c=f['counts'];m,v,h=[c[k] for k in ('marker','vertical','horizontal')]
 assert min(m['n'],v['n'],h['n'])>=8 and f['ids']==['node-566997277']
 x,y=v['x']/v['n']-m['x']/m['n'],v['y']/v['n']-m['y']/m['n']
 side,off=f['offsets'][0];assert side in ('left','right') and off==[-42 if side=='left' else 42,0]
 motion_cr.append([f['zoom'],f['moving'],side,x,y,h['x']/h['n']-m['x']/m['n']])
assert sum(f[1] for f in motion_cr)>40 and {f[2] for f in motion_cr if f[1]}=={'left','right'}
assert max(f[3] for f in motion_cr)-min(f[3] for f in motion_cr)<1.2
assert all(90<f[4]<98 for f in motion_cr)
assert all(f[5]>50 if f[2]=='left' else f[5]<-50 for f in motion_cr)
scope=[]
for mode in ['ordinary','untyped']:
 a=np.array(Image.open(root/f'scope-{mode}-0.png'));b=np.array(Image.open(root/f'scope-{mode}-1.png'))
 assert np.array_equal(a,b) and load(f'scope-{mode}-0.json')==load(f'scope-{mode}-1.json')
 scope.append([mode,0])
result=dict(oldSuffixOffsets=old,static=static,dense=dense,motion=motion_cr,scope=scope)
(root/'checks.json').write_text(json.dumps(result,indent=2)+'\n')
print('PASS original suffix mismatch',old)
print('PASS 16 long native two-column orientation variants: weighted centroid span',*[max(x['weightedCentroid'][i] for x in static)-min(x['weightedCentroid'][i] for x in static) for i in (0,1)])
print('PASS dense',len(dense),sum(x[1] for x in dense),'paired; zero orphans')
print('PASS',len(motion_cr),'render frames;',sum(f[1] for f in motion_cr),'moving; native x span',min(f[3] for f in motion_cr),max(f[3] for f in motion_cr),'y span',min(f[4] for f in motion_cr),max(f[4] for f in motion_cr))
print('PASS 2 scope controls pixel and query identical')
