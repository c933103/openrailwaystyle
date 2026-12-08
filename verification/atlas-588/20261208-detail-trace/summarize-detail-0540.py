import json, pathlib, collections, sys
f=pathlib.Path(sys.argv[1] if len(sys.argv)>1 else 'detail-trace-0540.json')
d=json.loads(f.read_text())
out=[]
for trial in d['detailTrace']:
 ev=trial['events']
 marks=[v for v in ev if v.get('name','').startswith('ATLAS:')]
 if not marks:
  print('no marks',trial['label'],len(ev));continue
 c=next((v for v in marks if v['name']=='ATLAS:trusted-detail-click'),None)
 start=(c or next(v for v in marks if 'trace-ready:' in v['name']))['ts']
 main=(marks[0]['pid'],marks[0]['tid'])
 end=next(v['ts'] for v in marks if v['name']=='ATLAS:trace-finish')
 main_ev=[v for v in ev if (v.get('pid'),v.get('tid'))==main and v.get('dur',0)>0 and start-2500<=v.get('ts',0)<end]
 windows=collections.defaultdict(list)
 for v in marks:
  if v['name'].endswith('-start'):
   windows[v['name'][6:-6]].append([v['ts'],None])
  elif v['name'].endswith('-end'):
   k=v['name'][6:-4]
   b=next((row for row in reversed(windows[k]) if row[1] is None),None)
   if b: b[1]=v['ts']
 spans={k:[[round((a-start)/1000,2),round((z-a)/1000,2)]for a,z in v if z is not None]for k,v in windows.items()}
 leg=next(x for x in d['motions'] if x['stage']=='sw-repeat-path' and x['label']==trial['label'] and x['repeat']==trial['repeat'] and x['viewport']==trial['viewport'])
 top=sorted(main_ev,key=lambda v:v['dur'],reverse=True)
 why=lambda v:(v.get('args')or{}).get('data',{}).get('type')
 summary=dict(label=trial['label'],viewport=trial['viewport'],repeat=trial['repeat'],state=trial['state'],variant=trial.get('variant','exact'),observer_equal_skipped=sum(v['name']=='ATLAS:observer-equal-resize-skipped' for v in marks),observer_changed_resizes=sum(v['name']=='ATLAS:observer-changing-resize-preserved' for v in marks),roi_hash=leg['sample']['roiHash'],main=list(main),events=len(ev),user_mark_count=len(marks),spans=spans,raf_max=round(max(leg['rafIntervalsMs'],default=0),2),first_to_last=round((end-start)/1000,2),provider_reads=leg['fixtureProvider']['requestCount'],cache_hits=sum(x.get('browserCache',False)or x.get('diskCache',False) for x in leg['browserTiles']),rail_ink=leg['sample']['railInk'],long=[[v['name'],round((v['ts']-start)/1000,2),round(v['dur']/1000,2),why(v)]for v in top[:40]])
 out.append(summary)
 for row in [summary]:
  print(trial['viewport']['width'],trial['repeat'],trial['label'],'tile',row['provider_reads'],row['cache_hits'],'raf max',row['raf_max'])
  print('top',row['long'][:12])
  print('slots',{k:v[:4] for k,v in spans.items()})
f.with_name(f.stem+'-summary.json').write_text(json.dumps(out,indent=2)+'\n')
