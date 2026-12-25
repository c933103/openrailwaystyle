from pathlib import Path
import json,zipfile,re,statistics,hashlib
root=Path('atlas-0540')
out={}
for p in sorted(root.glob('*.zip')):
 z=zipfile.ZipFile(p);assert z.testzip() is None
 base='renderer-contrast/'
 order=z.read(base+'order.txt').decode().strip()
 arms={}
 for a in ['natural','induced']:
  cov=json.loads(z.read(base+a+'-coverage.json'));assert cov['cases']==cov['complete']==228 and cov['failures']==[]
  logs=z.read(base+a+'.log').decode().splitlines()
  ev=[]
  for line in logs:
   m=re.match(r'(ATLAS_MODULE_WORKER|ATLAS_NATIVE_DECODE_WORKER|ATLAS_DELAYED_NATIVE_RESULT) (\{.*\})$',line)
   if m:ev.append(dict(source=m[1],**json.loads(m[2])))
  proc=[json.loads(v) for v in z.read(base+a+'-process.ndjson').splitlines() if v]
  peak=max(p['memory_kib']['VmRSS'] for t in proc for p in t.get('processes',[]) if p['comm']=='WPEWebProcess')
  w=[json.loads(v) for v in z.read(base+a+'/case-witness.ndjson').splitlines()]
  assert len(w)==228
  case_keys=[(s['sample']['projection'],s['sample']['name'],s['sample']['zoom'],s['sample']['ids'],s['sample']['painted']) for s in w]
  arm={'coverage':cov,'runtimeSec':proc[-1]['elapsed_sec'],'peakWpeRssKiB':peak,'lastReader':w[-1]['reader'],'lastFailures':w[-1]['failures'],'idle':json.loads(z.read(base+a+'/idle-witness.json'))['idle'],'workerEvents':ev,'orderedCaseKeySha256':hashlib.sha256(json.dumps(case_keys,sort_keys=True).encode()).hexdigest()}
  if a=='induced':
   m=json.loads(z.read(base+'induced-manipulation.json'))
   target=m['identified']['id'];term=m['terminationRequested']['at']
   closed=[e for e in ev if e['kind']=='playwright-closed' and e['id']==target]
   new=[e for e in ev if e['kind']=='playwright-created' and e['at']>term]
   assert len(closed)==1 and len(new)==1
   arm['manipulation']=m;arm['closeLatencyMs']=closed[0]['at']-term;arm['replacementObservedMs']=new[0]['at']-term
  arms[a]=arm
 out[p.name]={'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'bytes':p.stat().st_size,'order':order,'arms':arms}
(root/'summary.json').write_text(json.dumps(out,indent=2)+'\n')
for p,v in out.items():
 print(p,v['order'])
 for a,s in v['arms'].items():
  print(a,s['runtimeSec'],s['peakWpeRssKiB'],s['lastFailures'],s.get('closeLatencyMs'),s.get('replacementObservedMs'),s['orderedCaseKeySha256'][:10])
