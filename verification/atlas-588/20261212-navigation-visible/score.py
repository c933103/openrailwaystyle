"""Score visual witnesses without using queryRenderedFeatures as paint evidence."""
import base64,hashlib,io,json,statistics,sys,collections
from pathlib import Path
import numpy as np
from PIL import Image
p=Path(sys.argv[1])
def packet(d):
 f=d/'timeline-0-webgl.json'; s=json.loads((d/'sample-chromium-0-webgl.json').read_bytes()); tr=json.loads(f.read_bytes())['traceEvents']
 nav=next(x for x in tr if x['name']=='navigationStart' and '?mode=infrastructure&' in x['args'].get('data',{}).get('documentLoaderURL',''))
 shots=sorted([x for x in tr if x['name']=='Screenshot' and x['args']['expected_display_time']>=nav['ts']],key=lambda x:(x['args']['expected_display_time'],x['args']['frame_sequence']))
 def img(x): return np.asarray(Image.open(io.BytesIO(base64.b64decode(x['args']['snapshot']))).convert('RGB'),dtype=np.int16)
 return s,tr,nav,shots,img
def last(d):
 _,_,_,shots,img=packet(d)
 return img(shots[-1])
def D(a,b):return abs(a-b).max(axis=2)
def mk(full,blank,f,other):
 h,w=blank.shape[:2]; roi=np.zeros((h,w),dtype=bool);roi[int(.30*h):int(.70*h),int(.22*w):int(.78*w)]=True
 mask=roi&(D(f,blank)>=45)&(D(other,blank)<=14)&(D(full,f)<=20)&(D(full,blank)>=42)
 assert mask.sum()>=7,(int(mask.sum()),blank.shape)
 return mask,full[mask],blank[mask]
def score(im,sig):
 m,f,b=sig;v=im[m];return float(np.mean(abs(v-f).max(axis=1)+13<abs(v-b).max(axis=1)))
blank,r,s,f=[last(p/x) for x in ['control-blank','control-no-station','control-no-rail','00-blank']]
masks=[mk(f,blank,r,s),mk(f,blank,s,r)]
neg=[[score(x,m) for m in masks] for x in [blank,r,s,f]]
assert neg==[[0,0],[1,0],[0,1],[1,1]],neg
digest=lambda b:hashlib.sha256(b).hexdigest()
rows=[]
for d in sorted(x for x in p.iterdir() if x.is_dir() and x.name[:2].isdigit()):
 s,tr,nav,shots,img=packet(d); assert not s['errors'],s['errors']
 a=lambda t:round((t-nav['ts'])/1000,3)
 vals=[[a(e['args']['expected_display_time']),*[round(score(img(e),m),3) for m in masks]] for e in shots]
 events=collections.defaultdict(list); swaps=collections.defaultdict(list)
 for e in tr:
  if e['name']=='PipelineReporter' and e['pid']==nav['pid'] and e['ph']=='b':
   r=e.get('args',{}).get('frame_reporter',{})
   if all(k in r for k in ['frame_source','frame_sequence']):
    events[(r['frame_source'],r['frame_sequence'])].append(r)
  elif e['name']=='Graphics.Pipeline':
   g=e.get('args',{}).get('chrome_graphics_pipeline',{})
   if g.get('step')=='STEP_FINISH_BUFFER_SWAP' and g.get('display_trace_id') is not None:
    swaps[g['display_trace_id']].append(a(e['ts']))
 j=next(i for i,x in enumerate(vals) if min(x[1:])>=.25)
 target=shots[j]
 matches=events[(target['args']['source_id'],target['args']['frame_sequence'])]
 present=[{'state':r['state'],'displayTraceId':str(r.get('display_trace_id')),
           'finishSwapMs':swaps.get(r.get('display_trace_id'),[])} for r in matches]
 assert present and all(len(t['finishSwapMs'])==1 for t in present),(d,present)
 stops=[(a(e['ts']),a(e['ts']+e['dur']),round(e['dur']/1000,3)) for e in tr if e['name']=='LayerTreeHost::~LayerTreeHost' and e['pid']==nav['pid'] and e['tid']==nav['tid'] and e.get('dur',0)>=5000]
 row={'case':d.name,'arm':s['prep'],'browser':s['browser'],'positiveImageBracketMs':[vals[j-1][0] if j else None,vals[j][0]],
      'firstRailMs':next(x[0] for x in vals if x[1]>=.25),'firstStationMs':next(x[0] for x in vals if x[2]>=.25),
      'firstQueryWitnessMs':s['milestones'][0]['first']['now'],'frameReporter':present,
      'captureEventMs':a(target['ts']),'targetScores':vals[j][1:],'finalScores':vals[-1][1:],
      'retiredTasks':[
        {'stack': t.get('args',{}), 'finishGL':any(e['name']=='ProxyImpl::FinishGLOnImplThread' and begin<=a(e['ts'])<=end for e in tr)}
        for begin,end,_ in stops for t in tr if t['name']=='ThreadControllerImpl::RunTask' and (t['pid'],t['tid'])==(nav['pid'],nav['tid']) and a(t['ts'])<=begin and a(t['ts']+t.get('dur',0))>=end],
      'railFirstProtocolMs':next(x[0] for x in s['observation']['admission'] if x[1]=='rail-protocol'),
      'stationFirstProtocolMs':next(x[0] for x in s['observation']['admission'] if x[1]=='station-protocol'),
      'primerSameRenderer':any(t['name']=='navigationStart' and '__blank-harness' in t['args'].get('data',{}).get('documentLoaderURL','') and t['pid']==nav['pid'] for t in tr),
      'stops':stops,'tiles':len(s['ledger']),'bytes':sum(x[-1] for x in s['ledger']),
      'dpr':s['deviceScaleFactor'],'viewport':s['milestones'][0]['settled']['canvases'],
      'payloadLedgerHash':digest(json.dumps(sorted((x[1],x[2],x[-1]) for x in s['ledger'])).encode()),
      'canvasPngHash':digest((d/'webgl-0-cold.png').read_bytes())}
 rows.append(row)
assert len(rows)==8 and len({x['payloadLedgerHash'] for x in rows})==1
groups={}
for k in ['blank','same-origin']:
 rr=[x for x in rows if x['arm']==k]
 groups[k]={'n':len(rr),'pixel_first_ms':[x['positiveImageBracketMs'][1] for x in rr],'query_ms':[x['firstQueryWitnessMs'] for x in rr],
    'median_pixel_ms':statistics.median(x['positiveImageBracketMs'][1] for x in rr),
    'median_max_teardown_ms':statistics.median(max([s[2] for s in x['stops']] or [0]) for x in rr), 'median_sum_teardown_ms':statistics.median(sum(s[2] for s in x['stops']) for x in rr), 'teardown_counts':[len(x['stops']) for x in rr]}
print(json.dumps(dict(groups=groups,rows=rows,masks=[int(x[0].sum()) for x in masks],negativeControls=neg),indent=2,sort_keys=True))
