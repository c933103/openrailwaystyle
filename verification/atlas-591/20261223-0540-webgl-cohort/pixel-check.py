from PIL import Image
from scipy.ndimage import label
import numpy as np, json
from pathlib import Path
def marks(file):
 a=np.array(Image.open(file).convert("RGB")); mask=(a[:,:,0]>220)&(a[:,:,1]<55)&(a[:,:,2]>220)
 l,n=label(mask);out=[]
 for i in range(1,n+1):
  y,x=np.where(l==i)
  if len(y)>6:out.append({"x":float(x.mean()),"y":float(y.mean()),"pixels":len(y)})
 return sorted(out,key=lambda v:v["x"])
def check(file,results):
 result=[]
 for c in results['cases']:
  o=c['opts'];stem='-'.join([file,o['name'],o['arm'],o['scenario'],o['lang']]);p=Path('screens')/(stem+'.png')
  if not p.exists():continue
  r=c['stages']['ready'];m=marks(p);exp=r['visual'] if c.get('witness',{}).get('duplicate') or any(f['props'].get('atlas_join_generation') for f in r['target']) else r['providerPoint']
  result.append({"stem":stem,"marks":m,"expected":exp,"errors":[((v['x']+.5-exp[0])**2+(v['y']+.5-exp[1])**2)**.5 for v in m]})
  # Count target sites near the two candidate coordinates; other station
  # markers are deliberately present as a same-screen negative control.
  if ((r['source'][0]-r['visual'][0])**2+(r['source'][1]-r['visual'][1])**2)**.5>12:
   result[-1]['targetSourceClusters']=sum((v['x']+.5-r['source'][0])**2+(v['y']+.5-r['source'][1])**2<36 for v in m)
   result[-1]['targetVisualClusters']=sum((v['x']+.5-r['visual'][0])**2+(v['y']+.5-r['visual'][1])**2<36 for v in m)
 return result
out=check('per-level',json.load(open('results/per-level-webgl.json')))+check('cohort',json.load(open('results/full-final.json')))
out+=check('cohort',json.load(open('results/dynamic-fallback.json')))+check('cohort',json.load(open('results/dynamic-promotion.json')))
Path('results/pixel-results.json').write_text(json.dumps(out,indent=2));print(json.dumps(out,indent=2))
