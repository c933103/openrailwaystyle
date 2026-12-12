import base64, io, json, sys
from pathlib import Path
import numpy as np
from PIL import Image
root=Path(sys.argv[1]); dirs=sorted(d for d in root.glob('vis-*') if d.is_dir())
def img(s):
    return np.array(Image.open(io.BytesIO(base64.b64decode(s))).convert('RGB'), dtype=np.int16)
def frames(d):
    path=d/'timeline-0-webgl.json'
    out=d/'screenshots.json'
    if out.exists(): return json.loads(out.read_text())
    trace=json.loads(path.read_text())['traceEvents']
    nav=next(x['ts'] for x in trace if x['name']=='navigationStart' and '?mode=infrastructure&' in x['args'].get('data',{}).get('documentLoaderURL',''))
    rows=sorted([(round((x['args']['expected_display_time']-nav)/1e3,4),x['args']['frame_sequence'],x['args']['snapshot']) for x in trace if x['name']=='Screenshot' and x['args']['expected_display_time']>=nav])
    out.write_text(json.dumps(rows,separators=(',',':')))
    return rows
assert len(dirs)==7, dirs
tr={d.name:frames(d) for d in dirs}
assert all(tr.values())
nrail,nstation,nlabel,base,alt=[img(tr[d.name][-1][-1]) for d in dirs[:5]]
roi=np.zeros(base.shape[:2],dtype=bool);h,w=roi.shape;roi[int(.29*h):int(.72*h),int(.14*w):int(.85*w)]=True
def delta(a,b):return abs(a-b).max(axis=2)
cases={
 'rail':(base,nrail,roi&(delta(base,alt)<=12)&(delta(base,nrail)>=50)&(delta(base,nlabel)<=12)&(delta(base,nstation)<=12)),
 'label':(base,nlabel,roi&(delta(base,nlabel)>=55)&(delta(base,alt)<=12)&(delta(base,nrail)<=12)),
}
for k,(_,_,mask) in cases.items(): assert mask.sum()>=5, (k,mask.sum())
def score(dst,pos,neg,mask):
    return float(np.mean(abs(dst[mask]-pos[mask]).max(axis=1)+12<abs(dst[mask]-neg[mask]).max(axis=1)))
result={'threshold':.30,'markerOnlyStrongPixels':int((roi&(delta(nlabel,nstation)>=42)).sum()),'masks':{k:int(v[-1].sum()) for k,v in cases.items()},'runs':{}}
for d,rows in tr.items():
    observations=[]
    for t,n,s in rows:
        picture=img(s)
        observations.append([t,n,{k:round(score(picture,*params),4) for k,params in cases.items()}])
    out=result['runs'][d]={}
    for name,selected in [('rail',['rail']),('label',['label']),('rail_and_label',list(cases))]:
        j=next((i for i,(t,n,f) in enumerate(observations) if all(f[k]>=.30 for k in selected)),None)
        out[name]=[observations[j-1][0] if j else None,observations[j][0]] if j is not None else None
    out['settled']=observations[-1][-1]
    out['observations']=observations
print(json.dumps(result,indent=2))
