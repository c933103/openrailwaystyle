import zipfile,json,pathlib,hashlib
def filehash(p):return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()
rows={}
for p in ('17801548275','17799618459','17801330176','17800666627'):
 q=p+'.zip';z=zipfile.ZipFile(q);assert z.testzip() is None
 row={'artifactId':int(p),'bytes':pathlib.Path(q).stat().st_size,'sha256':filehash(q),'members':len(z.infolist())}
 for n in z.namelist():
  if n.endswith('mac-startup-controls.json'):
   x=json.loads(z.read(n));row['vendorSha256']=x['vendor'];row['controls']=[{'mode':r['mode'],'kind':r['kind'],'preserveDrawingBuffer':r['preserve'],'version':r['version'],'contextCreated':r['witness']['contexts'][0]['created'],'contextAttributes':r['witness']['contexts'][0]['attributes'],'contextLossMs':r['witness']['events'][0]['at']-r['witness']['contexts'][0]['at'],'pixelsExact':r['result'].get('pixelsExact'),'firstRead':(r['result'].get('reads') or [None])[0],'styleLoaded':r.get('styleLoaded'),'renders':r['result'].get('renders')} for r in x['rows']]
  elif n.endswith('mainline-profile-failure.json'):
   x=json.loads(z.read(n));row['actualColdFailure']={'phase':x['phase'],'message':x['message'],'events':x['runner']['pageProgress']['events'],'latestHeartbeat':x['runner']['pageProgress']['latestHeartbeat'],'routes':x['runner']['workerRoutes']}
  elif n.endswith('mainline-reference.json'):
   x=json.loads(z.read(n));row['synthetic']={'samples':len(x['samples']),'appSamples':len(x['appSamples']),'timing':x['timing'],'providerRequests':x['providerRequests'],'scope':x['scope']}
  elif n.endswith('diagnostic-result.json'):
   x=json.loads(z.read(n));row.setdefault('subset',{})[x['mode']]={'samples':len(x['samples']),'minPaint':min(a['painted'] for a in x['samples']),'lastLatencyMs':x['samples'][-1]['latencyMs'],'decodedTileBytes':x['profiles'][0]['decodedTileBytes']}
  elif n.endswith('mainline-failure.json'):
   x=json.loads(z.read(n));row['worldwideFailure']={'name':x['name'],'zoom':x['zoom'],'projection':x['projection'],'profile':x['profile'],'heartbeat':x['runner']['pageProgress']['latestHeartbeat'],'routes':x['runner']['workerRoutes']}
 rows[p]=row
print(json.dumps({'head':'e2a383d8f06e1e7bc3e5567154c269a3f0e93b48','artifacts':rows,'liveIndexSha256':filehash('live-index.html'),'main':json.load(open('main-ref.json'))['object']['sha']},indent=2))
