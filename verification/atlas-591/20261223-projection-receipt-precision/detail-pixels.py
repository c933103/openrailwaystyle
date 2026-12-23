from PIL import Image
import numpy as np,json,math
from pathlib import Path
out=[];raw=json.load(open('fixtures/genA/case.json'))['stations']
for source in ['mounted-detail-chromium-result.json','mounted-detail-firefox-result.json']:
 r=json.load(open(source));assert not r.get('error') and not r['outside']
 for c in r['cases']:
  s=c['s'];name=c['station'];p=s['real'];fine=c['detailPrecision'];stem='-'.join(['detail',c['browserName'],c['renderer'],name,'fine' if fine else 'max11'])
  assert s['hits'][0]['inspection']==raw[name]['source'] and s['hits'][0]['visualApplied']
  im=np.array(Image.open('screens/'+stem+'.png').convert('RGB'));y,x=np.indices(im.shape[:2])
  mask=(im[:,:,0]>180)&(im[:,:,1]<100)&(im[:,:,2]>180)&((x+.5-p[0])**2+(y+.5-p[1])**2<225);assert mask.any()
  center=[float(np.mean(x[mask]+.5)),float(np.mean(y[mask]+.5))]
  rgb=im.astype(int);dist=(x+.5-p[0])**2+(y+.5-p[1])**2
  greens=(rgb[:,:,1]-rgb[:,:,0]>35)&(rgb[:,:,1]-rgb[:,:,2]>35)&(dist>=64)&(dist<625)
  line=None
  if greens.sum()>=5:
   samples=np.stack([x[greens]+.5,y[greens]+.5],axis=1);mu=samples.mean(axis=0);_,_,vh=np.linalg.svd(samples-mu,full_matrices=False);line=abs(float(np.dot(np.array(center)-mu,vh[-1])))
  rec={'stem':stem,'query':c['error'],'pixel':math.dist(center,p),'localRasterLineDistancePx':line,'pixels':int(mask.sum()),'memberReads':len(c['memberReads'])}
  if fine:assert rec['pixel']<.25,rec
  else:assert rec['pixel']>1,rec
  out.append(rec)
Path('detail-pixel-results.json').write_text(json.dumps(out,indent=2)+'\n')
print(json.dumps(out,indent=2))
