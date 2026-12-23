from PIL import Image
import numpy as np,json,math
from pathlib import Path
out=[]
raw=json.load(open('data/case.json'))['stations']
for source in ['mounted-chromium-result.json','mounted-firefox-result.json']:
 r=json.load(open(source));assert not r.get('error') and not r['outside']
 for c in r['cases']:
  if c['arm']!='legacy':
   assert c['hits'][0]['inspection']==raw[c['name']]['source']
   assert c['hits'][0]['visualApplied']==(c['arm']=='candidate')
  if c['name']=='edge' and c['arm']=='candidate':assert 'node-201' in c['allIDs']
  p=c['expected'] if c['name']=='edge' else c['real']
  query=min(math.dist(f,p) for f in c['projected'])
  im=np.array(Image.open('screens/'+c['stem']+'.png').convert('RGB'))
  y,x=np.indices(im.shape[:2])
  v={'stem':c['stem'],'queryErrorPx':query,'coverage':c['allIDs'],'physicalBundles':len([k for k in c['physical'] if k['path'].endswith('.bundle.gz')]),'requests':len(c['requests'])}
  if c['zoom']>7:
   mask=(im[:,:,0]>180)&(im[:,:,1]<100)&(im[:,:,2]>180)&((x+.5-p[0])**2+(y+.5-p[1])**2<225)
   assert mask.any()
   center=[float(np.mean(x[mask]+.5)),float(np.mean(y[mask]+.5))]
   v['pixels']=int(mask.sum());v['pixelCenter']=center;v['pixelErrorPx']=math.dist(center,p)
   if c['arm']!='legacy':assert v['pixelErrorPx']<.25 and query<.10,(c['stem'],v)
   if c['name']=='tolgoit' and c['arm']=='legacy':assert v['pixelErrorPx']>1,c['stem']
   if c['name']!='edge':
    # Fit the visible served-way green run adjacent to the marker. This is
    # a local raster witness, not a global or exact vector geometry proof.
    rgb=im.astype(int)
    dist=(x+.5-p[0])**2+(y+.5-p[1])**2
    greens=(rgb[:,:,1]-rgb[:,:,0]>35)&(rgb[:,:,1]-rgb[:,:,2]>35)&(dist>=64)&(dist<625)
    if greens.sum()>=5:
     samples=np.stack([x[greens]+.5,y[greens]+.5],axis=1);mu=samples.mean(axis=0)
     _,_,vh=np.linalg.svd(samples-mu,full_matrices=False)
     lineDist=abs(float(np.dot(np.array(center)-mu,vh[-1])))
     v['localRasterLineDistancePx']=lineDist
  else:
   v['pixelsNote']='Two stations overlap at this regional zoom; individual pixel centroids not assessed.'
  if c.get('return'):
   assert c['return']['hits'][0]['id']==c['hits'][0]['id']
   assert (Path('screens')/(c['stem']+'.png')).read_bytes()==(Path('screens')/(c['stem']+'-return.png')).read_bytes()
   v['returnBytesIdentical']=True
   v['returnNewBundles']=len([k for k in c['return']['physical'] if k['path'].endswith('.bundle.gz')])-v['physicalBundles']
   assert v['returnNewBundles']==0
  out.append(v)
print(json.dumps(out,indent=2))
