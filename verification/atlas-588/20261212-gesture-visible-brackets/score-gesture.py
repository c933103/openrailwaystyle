"""Read Chromium compositor image samples, not RAF callbacks, for visible motion."""
import base64,io,json,sys,math
from pathlib import Path
from statistics import median
import numpy as np
from PIL import Image
from scipy.signal import fftconvolve

root=Path(sys.argv[1])
phases=('pan-out','pan-return','wheel-zoom')
def rgb(path):return np.asarray(Image.open(path).convert('RGB'),dtype=np.float32)
def picture(x):
 return np.asarray(Image.open(io.BytesIO(base64.b64decode(x['args']['snapshot']))).convert('RGB').resize((960,640),Image.Resampling.BILINEAR),dtype=np.float32)
def sat(im):return im[:,:,2]-im[:,:,0]
def locator(mode):
 # Positive template uses only station-name ink in an independent no-rail control.
 t=sat(rgb(root/f'{mode}-no-rail'/f'{mode}-0-pan-return.png'))[329:350,415:545]
 h,w=t.shape; t-=t.mean();den=np.sqrt(np.sum(t*t))
 assert den>500
 k=np.ones_like(t)
 def metrics(im):
  cr=sat(im)
  view=cr[135:450,365:855]
  conv=lambda a,q:fftconvolve(a,q[::-1,::-1],mode='valid')
  den2=np.sqrt(np.maximum(1,conv(view*view,k)-conv(view,k)**2/(h*w)))
  rho=conv(view,t)/(den*den2)
  y,x=np.unravel_index(np.argmax(rho),rho.shape)
  # Rail is a long contiguous stroke independently of the name. Text cannot
  # reach the fixed 210 px run of saturated color at this camera.
  r=(cr[150:435,545:755]>50).sum(axis=1)
  yy=int(np.argmax(r))+150
  return [float(rho[y,x]),int(x)+365+w//2,int(y)+135+h//2,int(r.max()),yy]
 return metrics

out={}
for mode in ('webgl','canvas'):
 met=locator(mode)
 controls={st:met(rgb(root/f'{mode}-{st}'/f'{mode}-0-pan-return.png')) for st in ('blank','no-rail','no-station','controls')}
 assert max(controls[x][0] for x in ('no-station','blank'))<.60,(mode,controls)
 assert min(controls[x][0] for x in ('no-rail','controls'))>=.72,(mode,controls)
 assert max(controls[x][3] for x in ('no-rail','blank'))<100,(mode,controls)
 assert min(controls[x][3] for x in ('no-station','controls'))>=140,(mode,controls)
 # Calibrate again on the actual lossy trace image channel, independently
 # of the timed trials. A stationary PNG is not the trace observation model.
 controls_trace={}
 for arm in ('blank','no-rail','no-station','controls'):
  d=root/f'{mode}-{arm}'
  ss=json.loads((d/f'sample-chromium-0-{mode}.json').read_bytes())
  ts=json.loads((d/f'timeline-0-{mode}.json').read_bytes())['traceEvents']
  n=next(x for x in ts if x['name']=='navigationStart' and '?mode=infrastructure&' in x['args'].get('data',{}).get('documentLoaderURL',''))
  cand=[x for x in ts if x['name']=='Screenshot']; vals=[]
  for m in ss['milestones'][1:]:
   when=m['settled']['now']
   best=min(cand,key=lambda x:abs((x['args']['expected_display_time']-n['ts'])/1000-when))
   vals.append(met(picture(best)))
  controls_trace[arm]=vals
 negatives=[x[0] for arm in ('blank','no-station') for x in controls_trace[arm]]
 positives=[x[0] for arm in ('no-rail','controls') for x in controls_trace[arm]]
 rneg=[x[3] for arm in ('blank','no-rail') for x in controls_trace[arm]]
 rpos=[x[3] for arm in ('no-station','controls') for x in controls_trace[arm]]
 assert max(negatives)+.03<min(positives),(mode,controls_trace)
 assert max(rneg)+22<min(rpos),(mode,controls_trace)
 stationThreshold=(max(negatives)+min(positives))/2
 railThreshold=(max(rneg)+min(rpos))/2
 rows=[]
 for d in sorted(d for d in root.iterdir() if d.is_dir() and d.name[:2].isdigit() and d.name.endswith(mode)):
  file=d/f'sample-chromium-0-{mode}.json'
  trace=d/f'timeline-0-{mode}.json'
  if not (file.exists() and trace.exists()):continue
  s=json.loads(file.read_bytes());tr=json.loads(trace.read_bytes())['traceEvents']
  assert not s['errors'],(d,s['errors'])
  nav=next(x for x in tr if x['name']=='navigationStart' and '?mode=infrastructure&' in x['args'].get('data',{}).get('documentLoaderURL',''))
  ms=lambda t:(t-nav['ts'])/1000
  shots=sorted([x for x in tr if x['name']=='Screenshot' and x['args']['expected_display_time']>=nav['ts']],key=lambda x:x['args']['expected_display_time'])
  shots=[(ms(x['args']['expected_display_time']),met(picture(x))) for x in shots if ms(x['args']['expected_display_time'])>300]
  steps={m['name']:m for m in s['milestones']}
  clock=s['observation']['trace']['inputs']
  data={}
  for i, phase in enumerate(phases):
   lo=steps[phase]['begin']; hi=steps[phases[i+1]]['begin'] if i+1<len(phases) else math.inf
   events=[x for x in clock if lo<=x[1]<hi]
   if phase=='wheel-zoom':
    inp=next(x[1] for x in events if x[0]=='wheel')
   else:
    dn=next(x[1] for x in events if x[0]=='pointerdown')
    inp=next(x[1] for x in events if x[0]=='pointermove' and x[1]>=dn)
   before=met(rgb(d/f'{mode}-0-{("cold",*phases)[i]}.png'))
   after=met(rgb(d/f'{mode}-0-{phase}.png'))
   valid=lambda m:m[0]>=stationThreshold and m[3]>=railThreshold
   drift=lambda p,q:(math.hypot(p[1]-q[1],p[2]-q[2]),abs(p[4]-q[4]))
   if not (valid(before) and valid(after)):
    data[phase]={'notMeasured':'endpoint target inaccessible','before':before,'after':after};continue
   distance=drift(before,after)
   if min(distance)<6:
    data[phase]={'notMeasured':'target barely moves','before':before,'after':after};continue
   seq=[(t,m) for t,m in shots if lo-160<=t<hi]
   k=next((j for j,(t,m) in enumerate(seq) if t>=inp and valid(m) and min(drift(m,before))>=4),None)
   if k is None:
    data[phase]={'notMeasured':'no post-input co-movement sample','targets':distance};continue
   prior=seq[k-1][0] if k else None;t,m=seq[k]
   data[phase]={'inputMs':inp,'gestureMarkMs':lo,'capturedBracketFromInputMs':[round(max(0,prior-inp),2) if prior is not None else None,round(t-inp,2)],
          'firstPositiveTemplateScore':round(m[0],4),'stationAndRailEndpointDisplacementPx':distance,'featureLocations':[before[1:3]+[before[4]],after[1:3]+[after[4]]]}
  tile={}
  for k,*row in s['ledger']:tile[k]=tile.get(k,0)+1
  rows.append({'trial':d.name,'phases':data,'providerRequests':tile,'navigationHistory':s['prep']})
 out[mode]={'featureControls':controls,'lossyControls':controls_trace,'thresholds':[stationThreshold,railThreshold],'trials':rows}
print(json.dumps(out,indent=2))
