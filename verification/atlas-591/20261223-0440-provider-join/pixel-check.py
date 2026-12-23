import json,sys,math
from pathlib import Path
from PIL import Image
import numpy as np
from scipy.ndimage import label,find_objects
p=Path('.');results={}
for name in ['chromium','firefox']:
 for prefix in ['', 'cold-', 'language-']:
  f=p/f'mounted-provider-{prefix}{name}.json'
  if not f.exists():continue
  data=json.load(open(f));assert not data.get('error') and not data['outside']
  out=[]
  for c in data['cases']:
   o=c['opts'];stem='-'.join([name,o['name'],o['arm'],o['scenario'],o['lang']]);ready=c['stages']['ready']
   arr=np.array(Image.open(p/f'screens/{stem}-ready.png').convert('RGB'))
   pix=(arr[:,:,0]>200)&(arr[:,:,1]<75)&(arr[:,:,2]>200)
   components,n=label(pix); centers=[]
   for i,s in enumerate(find_objects(components),1):
    ys,xs=np.where(components[s]==i)
    if len(xs)<6:continue
    centers.append([float(xs.mean()+s[1].start+.5),float(ys.mean()+s[0].start+.5),len(xs)])
   projected=o['arm']=='candidate' and o['scenario'] not in ['fail-anchor','stale','different','displaced']
   missing=o['arm']=='candidate-before-demand'
   target=ready['anchor'] if projected else ready['providerPoint']; source=ready['providerPoint']
   nearest=lambda pt: min((math.dist(v[:2],pt) for v in centers),default=None)
   value={'case':stem,'expected':'missing' if missing else 'anchor' if projected else 'source','centroids':centers,'target':target,'source':source,'servedAnchor':ready['anchor'],'errPx':nearest(target),'anchorErrPx':nearest(ready['anchor']),'sourceErrPx':nearest(source)}
   if missing:assert not centers
   else:assert value['errPx']<1.0,(stem,value)
   if projected and o['name'] in ('tolgoit','sukh'):assert value['sourceErrPx']>15
   if o['scenario']=='delay-anchor':
    initial=np.array(Image.open(p/f'screens/{stem}-pending.png').convert('RGB')); final=arr
    s=c['stages']['pending'];dx=ready['anchor'][0]-s['source'][0];dy=ready['anchor'][1]-s['source'][1]
    value['scriptDisplacements']=[]
    for t in s['frame']['text']:
     if not(t['vertical'] or 'Толгойт' in t['t']):continue
     k=next(k for k in ready['frame']['text'] if k['t']==t['t']);value['scriptDisplacements'].append({'text':t['t'],'vertical':t['vertical'],'dx':k['x']-t['x'],'dy':k['y']-t['y'],'expected':[dx,dy]})
    assert (p/f'screens/{stem}-return.png').read_bytes()==(p/f'screens/{stem}-ready.png').read_bytes(), stem
   out.append(value)
  results[name+'-'+prefix]=out
print(json.dumps(results,ensure_ascii=False,indent=2))
