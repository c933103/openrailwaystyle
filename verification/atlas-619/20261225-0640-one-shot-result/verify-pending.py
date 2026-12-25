import zipfile,pathlib,json,re,collections,importlib.util,bisect,sys
p=pathlib.Path(sys.argv[1]); spec=importlib.util.spec_from_file_location('check',pathlib.Path(sys.argv[2]));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
out={}
for n in ['17830081773','17828999271']:
 z=zipfile.ZipFile(p/(n+'.zip'));assert z.testzip() is None
 arms={}
 for a in ['natural','pending']:
  base='renderer-contrast/'
  logs=z.read(base+a+'.log').decode().splitlines()
  proc=[json.loads(x) for x in z.read(base+a+'-process.ndjson').splitlines() if x]
  ps=[(x['epoch_ns']//1000000,max(t.get('memory_kib',{}).get('VmRSS',0) for t in x['processes'] if t['comm']=='WPEWebProcess')) for x in proc if any(t['comm']=='WPEWebProcess' for t in x.get('processes',[]))]
  d={'coverage':json.loads(z.read(base+a+'-coverage.json')),'peakWpeRssKiB':max(v for _,v in ps),'runtimeSeconds':proc[-1]['elapsed_sec'],'attempts':[]}
  ev=[]
  for i,l in enumerate(logs):
   e=re.fullmatch(r'(ATLAS_ACTIVE_NATIVE_PENDING|ATLAS_MODULE_WORKER|ATLAS_NATIVE_DECODE_WORKER) (\{.*\})',l)
   if e:ev.append((i,dict(source=e[1],**json.loads(e[2]))))
  ids=[(i,e) for i,e in ev if e['kind']=='identified-compressed-tile']
  for i,(start,e) in enumerate(ids):
   end=ids[i+1][0] if i+1<len(ids) else len(logs)
   selected=logs[start:end]
   r=m.verify(selected)
   term=r['terminationRequested']['at']; before=[(t,v) for t,v in ps if t<=term]; after=[(t,v) for t,v in ps if t>term]
   r['nearestRssBeforeKiB']=before[-1][1] if before else None
   r['nearestRssAfterKiB']=after[0][1] if after else None
   r['beforeLagMs']=term-before[-1][0] if before else None
   r['afterLagMs']=after[0][0]-term if after else None
   d['attempts'].append(r)
  d['expectedSingleManipulation']=len(ids)==1 if a=='pending' else len(ids)==0
  arms[a]=d
 out[n]=arms
 for a,d in arms.items():
  print(n,a,d['coverage']['complete'],d['peakWpeRssKiB'],d['runtimeSeconds'],len(d['attempts']))
  for r in d['attempts']:
   print('  ',r['identified']['job'],r['nativeOutputBytes'],r['pendingRead']['read'],r['playwrightClose']['at']-r['terminationRequested']['at'] if r['playwrightClose'] else None,r['nearestRssBeforeKiB'],r['nearestRssAfterKiB'])
(p/'atlas-pending-analysis.json').write_text(json.dumps(out,indent=2)+'\n')
