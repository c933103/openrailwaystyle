import pathlib,zipfile,json,hashlib,statistics,math
p=pathlib.Path('.'); z=zipfile.ZipFile(p/'paired.zip'); w=zipfile.ZipFile(p/'worldwide.zip')
assert z.testzip() is None and w.testzip() is None
assert hashlib.sha256((p/'paired.zip').read_bytes()).hexdigest()=='59d61a2f5749268e566d58572cb98db5f0b9f158d85d130032cee15520a618cb'
assert hashlib.sha256((p/'worldwide.zip').read_bytes()).hexdigest()=='8619b29f2e60a27f5248fe8ab5b27567ec780dead16c8aeb6717edd8ba059395'
prefix='browser-review/diagnostic-paired/'
statuses=z.read(prefix+'status.tsv').decode().splitlines();assert statuses==['fresh-a\t0\t0','predecessors\t1\t0','fresh-b\t0\t0']
out={'pairedArtifact':{'id':17785347569,'sha256':hashlib.sha256((p/'paired.zip').read_bytes()).hexdigest(),'members':len(z.namelist())},'worldwideArtifact':{'id':17785681925,'sha256':hashlib.sha256((p/'worldwide.zip').read_bytes()).hexdigest(),'members':len(w.namelist())},'generation':'b0bbe9ea2e5243c366465d72','arms':{}}
previous=None
for mode,expected in [('fresh-a',76),('predecessors',636),('fresh-b',76)]:
 x=json.loads(z.read(prefix+mode+'/diagnostic-result.json')); assert x['generation']==out['generation'] and len(x['samples'])==x['expectedDiagnosticCount']==expected
 s=[a for a in x['samples'] if a['profile']=='safari'];assert len(s)==76
 identities=[(v['projection'],v['name'],v['zoom'],v['cameraZoom'],v['ids'],v['painted']) for v in s]
 if previous is not None:assert identities==previous
 previous=identities
 assert all(v['ids'] and v['painted']>0 for v in x['samples'])
 peak={}
 for line in z.read(prefix+mode+'-process.ndjson').splitlines():
  r=json.loads(line)
  for a in r.get('processes',[]):
   peak[a['comm']]=max(peak.get(a['comm'],0),a['rss_pages']*r['pagesize']/2**20)
 l=sorted(v['latencyMs'] for v in s)
 out['arms'][mode]={'allCases':expected,'safariCases':len(s),'medianMs':statistics.median(l),'p95NearestRankMs':l[math.ceil(.95*len(l))-1],'maxMs':max(l),'parisZ6':next(v for v in s if v['name']=='France–Paris' and v['zoom']==6),'peakWpeMiB':peak.get('WPEWebProcess'),'profiles':x['profiles']}
x=json.loads(w.read('browser-review/mainline-profile-failure.json'));r=x['runner'];q=r['pageProgress']
assert (x['profile'],x['projection'],x['name'],x['zoom'])==('safari','globe','United Kingdom–London',6)
assert not r['pending'] and not q['pending'] and not r['workerRoutes']['pending']
assert q['events'][-1]['kind']=='pixel-scan-end'
out['worldwideFailure']={'phase':x['phase'],'profile':x['profile'],'projection':x['projection'],'name':x['name'],'zoom':x['zoom'],'message':x['message'],'lastPageEvents':q['events'][-8:],'latestHeartbeat':q['latestHeartbeat'],'lastAssetEvents':r['events'][-10:],'pagePending':q['pending'],'assetPending':r['pending'],'workerRoutes':r['workerRoutes']}
print(json.dumps(out,indent=2))
