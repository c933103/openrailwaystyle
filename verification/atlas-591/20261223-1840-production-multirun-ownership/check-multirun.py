import json, sys, numpy as np
from pathlib import Path
from PIL import Image
from collections import Counter
p=Path(sys.argv[1] if len(sys.argv)>1 else 'evidence')
def data(n):return json.loads((p/(n+'.json')).read_text())
def render(n):return data(n)['records'][0]['rendered']
def cols(n):
 a=np.array(Image.open(p/(n+'.png')).convert('RGB'))[110:535,150:820].astype(int)
 r,g,b=a.transpose(2,0,1);m=(r<100)&(g>50)&(g<175)&(b>120)&(b>g+30)
 m[m.sum(axis=1)>20]=False
 xs=[i for i in range(m.shape[1]) if m[:,i].sum()>5 and np.ptp(np.where(m[:,i])[0])>=25]
 groups=[]
 for x in xs:
  if not groups or x-groups[-1][-1]>4: groups.append([])
  groups[-1].append(x)
 return [round(float(np.average(q,weights=m[:,q].sum(axis=0)))+150-450,2) for q in groups]
out={'pairs':{},'controls':{},'timing':{},'transition':{}}
for a in ['left','right','top','bottom']:
 for order in ['distinct','reverse']:
  k=a+'-'+order; s='multi-stock-'+k;c='multi-candidate-'+k
  x,y=cols(s),cols(c); assert abs(x[0])>40 and abs(y[0])<1 and 20<y[1]<24,(k,x,y)
  sh=next(iter(data(c)['layouts'][0]['shape'].values())); assert len(sh['groups'])==2 and sorted(v['count'] for v in sh['groups'])==[9,13]
  assert sh['groups'][1]['ink']['l']>sh['groups'][0]['ink']['r']
  assert render(c)==render(s)
  out['pairs'][k]={'stock_dx':x,'candidate_dx':y}
sh=next(iter(data('multi-candidate-left-repeat')['layouts'][0]['shape'].values()))
assert sh['groups'][0]['count']==39 and sh['groups'][0]['columns']==4
for k in ['ordinary','untyped','real']:
 s='multi-stock-all-'+k;c='multi-candidate-all-'+k
 assert render(s)==render(c)
 same=(p/(s+'.png')).read_bytes()==(p/(c+'.png')).read_bytes()
 if k!='real':assert same
 out['controls'][k]={'rendered':len(render(c)),'identical_png':same}
assert len(render('curated-candidate-all-distinct'))==2 and len(render('ownership-ownership-all-distinct'))==1
dense=render('ownership-dense-ownership-all-dense');assert len(set(x['id'] for x in dense))==len(dense)==11
for n,count in [('language-stock-all-distinct',2),('language-candidate-all-distinct',2),('ownership-language-ownership-all-distinct',1)]:
 q=data(n)['records'][-1]['languageSnapshots'];assert len(q)==20
 assert len(q[0]['rows'])==len(q[9]['rows'])==count
 for row in q[1:9]+q[10:]:assert not row['rows'] and row['raw']
for k in ['en','ja']:assert (p/('language-stock-'+k+'.png')).read_bytes()==(p/('language-candidate-'+k+'.png')).read_bytes()
for mode in ['candidate','ownership']:
 n='transition-'+mode+'-all-distinct';q=data(n)['records'][0]['transitions']
 out['transition'][mode]={str(k):v for k,v in Counter(tuple(r['sources']) for r in q).items()}
for folder in ['','timing-repeat/']:
 for mode in ['stock','candidate']:
  q=data(folder+'timing-'+mode+'-all-dense')['records'][-1]['movement']
  out['timing'][folder+mode]=[{'render_fps':round(sum(r['seg']==i and r['moving'] for r in q['render'])*1000/(s['end']-s['start']),2),'visible_ids':len(set(r['id'] for r in s['ids']))} for i,s in enumerate(q['segments'])]
print(json.dumps(out,indent=2))
