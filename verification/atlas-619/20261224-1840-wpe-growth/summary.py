import collections,datetime,hashlib,json,math,re,zipfile
from pathlib import Path
def zfile(p):
 q=zipfile.ZipFile(p);assert q.testzip() is None
 return q
def receipt(p,z):return {'file':p,'sha256':hashlib.sha256(Path(p).read_bytes()).hexdigest(),'bytes':Path(p).stat().st_size,'members':len(z.namelist())}
def rows(d):return [r for r in d['samples'] if r['profile']=='safari']
def key(r):return [r['profile'],r['projection'],r['name'],r['zoom'],r['cameraZoom'],r['ids'],r['painted']]
def h(x):return hashlib.sha256(json.dumps(x,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
a='17789309788.zip';z=zfile(a);prefix='browser-review/diagnostic-paired/'
out={'paired':receipt(a,z),'arms':[]}
allr=[]
for label,count in [('fresh-a',209),('predecessors',769),('fresh-b',209)]:
 d=json.loads(z.read(prefix+label+'/diagnostic-result.json'));r=rows(d)
 completed=[json.loads(l) for l in z.read(prefix+label+'/completed-cases.ndjson').splitlines()]
 assert completed==d['samples'] and len(completed)==count and len(r)==209 and all(x['painted']>0 and x['ids'] and x['zoom']==x['cameraZoom'] for x in completed)
 allr.append([key(x) for x in r]);t=[x['latencyMs'] for x in r];prof=next(p for p in d['profiles'] if p['name']=='safari')
 log=z.read(prefix+label+'.log').decode(errors='replace').splitlines()
 begin={};end={}
 for line in log:
  for kind,target in [('MAINLINE_CAMERA_EVAL_BEGIN ',begin),('MAINLINE_CAMERA_EVAL_END ',end)]:
   if line.startswith(kind):
    j=json.loads(line[len(kind):]);k=(j['profile'],j['projection'],j['name'],j['zoom']);assert k not in target;target[k]=datetime.datetime.fromisoformat(j['at'].replace('Z','+00:00'))
 assert set(begin)==set(end) and len(begin)==count
 camera=[(end[k]-begin[k]).total_seconds()*1000 for k in begin if k[0]=='safari'];assert len(camera)==209 and all(x>=0 for x in camera)
 target=('safari','globe','United Kingdom–London',6)
 monitor=[json.loads(l) for l in z.read(prefix+label+'-process.ndjson').splitlines()]
 rss=[];anon=[]
 for sample in monitor:
  for p in sample.get('processes',[]):
   if 'WPEWebProcess' in p.get('comm',''):
    rss.append(p.get('memory_kib',{}).get('VmRSS',0));anon.append(p.get('memory_kib',{}).get('RssAnon',0))
 out['arms'].append({'label':label,'count':count,'safari':len(r),'last':r[-1],'identityDigest':h(allr[-1]),'p95Ms':sorted(t)[math.ceil(.95*len(t))-1],'maxMs':max(t),'cameraEvalTargetMs':(end[target]-begin[target]).total_seconds()*1000,'cameraEvalP95Ms':sorted(camera)[math.ceil(.95*len(camera))-1],'cameraEvalMaxMs':max(camera),'profile':prof,'wpePeakRssKiB':max(rss,default=None),'wpePeakAnonKiB':max(anon,default=None)})
def compare(x,y):
 result=[]
 for a,b in zip(x,y):
  assert a[:5]==b[:5]
  assert set(a[5])==set(b[5]),(a[:5],len(set(a[5])^set(b[5])))
  if a!=b:result.append({'case':a[:5],'idsOrderEqual':a[5]==b[5],'painted':[a[6],b[6]]})
 return result
out['pairedDifferences']={k:compare(allr[0],x) for k,x in [('predecessors',allr[1]),('fresh-b',allr[2])]}
b='17788219615.zip';z=zfile(b);r=json.loads(z.read('browser-review/mainline-reference.json'));m=json.loads(z.read('mainline-output/manifest.json'))
assert len(r['samples'])==840 and len(r['appSamples'])==18 and all(x['painted']>0 and x['ids'] for x in r['samples']) and r['providerRequests']==0
normalDifferences=compare(allr[0],[key(x) for x in rows(r)[:209]])
out['worldwide']={**receipt(b,z),'generation':r['generation'],'inputSha256':m['inputSha256'],'acceptance':m['rendererAcceptance'],'profile':r['profiles'],'assetRequests':r['assetRequests'],'requestBytes':r['requestBytes'],'timing':r['timing'],'prefixIdentitySetsEqual':True,'prefixDifferences':normalDifferences}
out['mainFailures']=[]
for p in ['17772218673.zip','17768826118.zip']:
 z=zfile(p);j=json.loads(z.read('browser-review/mainline-profile-failure.json'));m=json.loads(z.read('mainline-output/manifest.json'));r=j['runner'];progress=r.get('pageProgress',{})
 out['mainFailures'].append({**receipt(p,z),'name':j['name'],'zoom':j['zoom'],'message':j['message'],'phase':j['phase'],'oldManifestInput':m['inputSha256'],'generation':m['generation'],'lastEvents':progress.get('events',[])[-4:],'lastHeartbeat':progress.get('latestHeartbeat'),'pagePending':progress.get('pending'),'runnerPending':r.get('pending')})
Path('summary.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n')
print(json.dumps({'arms':[{k:x[k] for k in ['label','count','safari','p95Ms','maxMs','cameraEvalTargetMs','cameraEvalP95Ms','cameraEvalMaxMs','wpePeakRssKiB']} for x in out['arms']],'worldwide':out['worldwide']['timing'],'requestBytes':out['worldwide']['requestBytes'],'mainFailures':[{k:x[k] for k in ['name','zoom','pagePending','runnerPending']} for x in out['mainFailures']]},indent=2))
