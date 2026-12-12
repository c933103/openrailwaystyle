import base64,io,json,sys,hashlib
from pathlib import Path
import numpy as np
from PIL import Image
p=Path(sys.argv[1]); controls=Path(sys.argv[2])
def load(file):
 tr=json.loads(file.read_bytes())['traceEvents']
 nav=next(x for x in tr if x['name']=='navigationStart' and '?mode=infrastructure&' in x['args'].get('data',{}).get('documentLoaderURL',''))
 shots=sorted([x for x in tr if x['name']=='Screenshot' and x['args']['expected_display_time']>=nav['ts']],key=lambda x:(x['args']['expected_display_time'],x['args']['frame_sequence']))
 assert shots,file
 frames=[((x['args']['expected_display_time']-nav['ts'])/1000,np.asarray(Image.open(io.BytesIO(base64.b64decode(x['args']['snapshot']))).convert('RGB'),dtype=np.int16)) for x in shots]
 return tr,nav,frames
def delta(a,b):return abs(a-b).max(axis=2)
def signature(full,blank,f,other):
 h,w=blank.shape[:2];roi=np.zeros((h,w),dtype=bool);roi[int(.30*h):int(.70*h),int(.22*w):int(.78*w)]=True
 mask=roi&(delta(f,blank)>=45)&(delta(other,blank)<=14)&(delta(full,f)<=20)&(delta(full,blank)>=42)
 return mask,full[mask],blank[mask]
def score(im,sig):
 m,f,b=sig;v=im[m];return np.mean(abs(v-f).max(axis=1)+13<abs(v-b).max(axis=1))
blank,r,s,f=[load(next((controls/x).glob('timeline-*webgl*')))[2][-1][1] for x in ['controls-blank','controls-no-station','controls-no-rail','fresh-0']]
masks=[signature(f,blank,r,s),signature(f,blank,s,r)]
negative=[[score(x,m) for m in masks] for x in [blank,r,s,f]]
assert negative==[[0,0],[1,0],[0,1],[1,1]],negative
rnd=lambda x:round(x,2)
results=[]
for folder in sorted(p.glob('fresh-*')):
 for sample in sorted(folder.glob('sample-*.json')):
  obj=json.loads(sample.read_bytes());mode=obj['mode'];arm=obj['arm'];i=sample.name.split('-')[2]
  tr,nav,images=load(folder/f'timeline-{i}-{mode}.json'); events=obj['observation']['admission']; assert not obj['errors']
  q=lambda k,s='',typ=None,pred=lambda _:True:next((rnd(e[0]) for e in events if e[1]==k and s in e[2] and (typ is None or e[3]==typ) and pred(e[0])),None)
  picture=folder/f'{mode}-{i}-cold.png'; times={}; result=dict(group=folder.name,index=i,arm=arm,mode=mode,browser=obj['browser'],count=len(obj['ledger']),bytes=sum(x[-1] for x in obj['ledger']),payloadLedgerSha=hashlib.sha256(json.dumps(sorted((x[1],x[2],x[-1]) for x in obj['ledger'])).encode()).hexdigest(),pngSha=hashlib.sha256(picture.read_bytes()).hexdigest())
  elapsed=lambda e:(e['ts']-nav['ts'])/1000
  for k in ('style-inputs-ready','webgl-constructor','preflight-release','preflight-context-lost','constructor-return','style.load','style-callback','apply-settings-start','canvas-mount','render','load','idle'):
   times[k]=q(k)
  for key,src,needle,phase in [('rail','railway','railway_line_high','rail-protocol'),('station','stations','standard_railway_text_stations/','station-protocol')]:
   meta=q('sourcedata',src,'metadata')
   if mode=='webgl':
    times[key+'Metadata']=meta
    times[key+'FirstTileQueue']=q('sourcedataloading',src,'source',lambda a: a>meta)
    times[key+'FirstTileProtocol']=q(phase,needle,'arrayBuffer')
   sent=q('pool-send',needle.rstrip('/')); times[key+'FirstProviderSend']=sent
  result['stagesMs']=times
  if folder.name=='no-webgl-settled':
   first=obj['milestones'][0]['first']; result['fallback']={'initialHash':first['fragment'],'settledHash':obj['observation']['finalHash'],'firstPaintCounts':first['flat'],'mapLibreAssets':[[r['name'].split('/')[-1],r['transferSize']] for r in obj['observation']['resources'] if 'maplibre-gl-' in r['name']]}

  result['demWorkers']=[dict(script=e['args']['data']['url'].split('/')[-1].split('?')[0],startMs=rnd(elapsed(e)),durationMs=rnd(e['dur']/1000)) for e in tr if e['name']=='EvaluateScript' and e.get('dur',0)>0 and any(name in e['args'].get('data',{}).get('url','') for name in ('/dem-worker.js','/terrain-3d-worker.js'))]
  if mode=='webgl':
   a=times['railFirstTileQueue'];b=times['railFirstTileProtocol']; assert a is not None and b is not None and b>=a
   result['preProtocolLayerTreeStops']=[dict(startMs=rnd(elapsed(e)),durationMs=rnd(e['dur']/1000)) for e in tr if e['pid']==nav['pid'] and e['tid']==nav['tid'] and e['name']=='LayerTreeHost::~LayerTreeHost' and e.get('dur',0)>0 and a<=elapsed(e)<=b]
   result['compositorStops']=[dict(startMs=rnd(elapsed(e)),durationMs=rnd(e['dur']/1000)) for e in tr if e['pid']==nav['pid'] and e['tid']==nav['tid'] and e['name']=='LayerTreeHost::~LayerTreeHost' and e.get('dur',0)>=10000]
   vals=[[rnd(t),*[rnd(score(im,m)) for m in masks]] for t,im in images]
   result['pixelFrames']={}
   for name,idx in [('rail',[1]),('station',[2]),('both',[1,2])]:
    j=next((i for i, x in enumerate(vals) if all(x[k]>=.25 for k in idx)),None)
    assert j is not None,(sample,name)
    result['pixelFrames'][name]=[vals[j-1][0] if j else None,vals[j][0]]
   result['finalPixelScores']=[rnd(score(images[-1][1],m)) for m in masks]
  results.append(result)
firefox=[]
for sample in sorted((p/'firefox-fallback').glob('sample-*.json')):
 obj=json.loads(sample.read_bytes())
 a=obj['observation']
 picture=(p/'firefox-fallback')/(sample.name.replace('sample-firefox-', 'canvas-').replace('-canvas.json','-cold.png'))
 first=obj['milestones'][0]['first']
 assert not obj['errors'] and first['flat']['rail'] and first['flat']['station']
 firefox.append(dict(browser=obj['browser'],arm=obj['arm'],hashAtFirstPaint=first['fragment'],hashAfterSettling=a['finalHash'],rendererAssets=[[r['name'].split('/')[-1],r['transferSize'],r.get('encodedBodySize')] for r in a['resources'] if 'maplibre-gl-' in r['name']],count=len(obj['ledger']),bytes=sum(x[-1] for x in obj['ledger']),pngSha=hashlib.sha256(picture.read_bytes()).hexdigest(),note=a['canvasModeNote']))
print(json.dumps(dict(firefox=firefox,pixelMaskCounts=[int(x[0].sum()) for x in masks],negativeControls=negative,rows=results),indent=2,sort_keys=True))
