import collections
import hashlib
import json
import pathlib
import sys
from PIL import Image, ImageChops
d=pathlib.Path(sys.argv[1]); samples={}
for p in sorted(d.glob('sample-*.json')):
 a=json.loads(p.read_bytes()); m=a['mode']; sample=int(p.stem.split('-')[2]); sc={}
 for s in a['milestones']:
  name=s['name']
  act=s['settled']
  mode=act.get('web') or act.get('flat') or {}
  f=d/f'{m}-{sample}-{name}.png'
  im=Image.open(f).convert('RGB')
  sc[name]={'rail':mode.get('rail'),'station':mode.get('station'),'zoom_proxy':act['fragment'],'camera':act.get('web'),
   'image_rgb_sha256':hashlib.sha256(im.tobytes()).hexdigest(),
   'object':a['observation']['object'] if name=='inspection' else None}
 r=collections.defaultdict(list)
 for phase,url,query,_,__,n in a['ledger']:r[phase].append([url,query,n])
 dataset={k:collections.Counter(map(tuple,v)) for k,v in r.items()}
 samples[m,a['arm'],sample]=(sc, dataset, p.name, a['errors'])
if len(samples)==4:
 pairs={'canvas':(('canvas','base',3),('canvas','guarded',2)),
  'webgl':(('webgl','base',0),('webgl','guarded',1))}
elif len(samples)==2:
 pairs={'webgl_1700_ms':(('webgl','base',0),('webgl','guarded',1))}
else:
 assert len(samples)==3, samples.keys()
 pairs={'webgl_ab_reversed':(('webgl','base',1),('webgl','guarded',0)),
  'webgl_aa':(('webgl','base',1),('webgl','base',2))}
out={}
for label,(k1,k2) in pairs.items():
 a,x,f,er=samples[k1]; b,y,g,gr=samples[k2]
 m=k1[0]
 assert not er and not gr
 assert a.keys()==b.keys()
 results={}
 for name in a:
  ua=collections.Counter(x.get(name,{})); ub=collections.Counter(y.get(name,{}))
  scores=[]
  for phase_counts in (ua,ub):
   scores.append({'requests':sum(phase_counts.values()),'bytes':sum(k[2]*v for k,v in phase_counts.items())})
  p=d/(m+'-'+f.split('-')[2]+'-'+name+'.png')
  q=d/(m+'-'+g.split('-')[2]+'-'+name+'.png')
  u,v=(Image.open(z).convert('RGB') for z in (p,q))
  differences=ImageChops.difference(u,v).convert('RGB')
  changed=sum(1 for c in differences.get_flattened_data() if c!=(0,0,0))
  results[name]={'stock':{**a[name],**scores[0]},'guarded':{**b[name],**scores[1]},'same_response_multiset':ua==ub,'changed_pixels':changed,'pixel_count':u.width*u.height,'diff_bbox':differences.getbbox()}
 out[label]=results
print(json.dumps(out,sort_keys=True,indent=2))
