import json,pathlib,statistics,zipfile
out={}
for id in ['17830081773','17828999271']:
 z=zipfile.ZipFile(id+'.zip');assert z.testzip() is None
 arms={}
 for arm in ['natural','pending']:
  def read(n):return z.read('renderer-contrast/'+n)
  coverage=json.loads(read(arm+'-coverage.json')); assert coverage['complete']==coverage['cases']==228 and not coverage['failures']
  rows=[json.loads(l) for l in read(arm+'/case-witness.ndjson').splitlines()]
  assert len(rows)==228
  keys=[tuple(x['sample'][k] for k in ('profile','projection','name','zoom')) for x in rows];assert len(set(keys))==228
  for x in rows:assert x['sample']['painted']>0 and len(x['sample']['ids'])==len(x['expected']) and set(x['sample']['ids'])==set(x['expected'])
  procs=[json.loads(l) for l in read(arm+'-process.ndjson').splitlines()]
  rss=[(x['epoch_ns']//1000000,t['memory_kib']['VmRSS'],t['memory_kib'].get('RssAnon',0)) for x in procs for t in x.get('processes',[]) if t['comm']=='WPEWebProcess']
  peak=max(rss,key=lambda x:x[1]);near=min(rows,key=lambda x:abs(x['timing']['traceEnd']-peak[0]))
  events=[]
  for l in read(arm+'.log').decode().splitlines():
   if l.startswith(('ATLAS_NATIVE_DECODE_WORKER ','ATLAS_MODULE_WORKER ','ATLAS_ACTIVE_NATIVE_PENDING ')):
    tag,data=l.split(' ',1);events.append(dict(source=tag,**json.loads(data)))
  terms=[x for x in events if x['kind']=='terminate-requested']
  outarm={'coverage':coverage,'runtimeSeconds':procs[-1]['elapsed_sec'],'p95LatencyMs':statistics.quantiles([x['sample']['latencyMs'] for x in rows],n=20,method='inclusive')[-1],'peak':dict(epochMs=peak[0],rssKiB=peak[1],anonKiB=peak[2],nearestCase=near['sample']['name'],projection=near['sample']['projection'],zoom=near['sample']['zoom']),'lastReader':rows[-1]['reader'],'terminations':[]}
  for t in terms:
   close=next((a for a in events if a['kind']=='playwright-closed' and a['id']==t['id'] and a['at']>=t['at']),None)
   create=next((a for a in events if a['kind']=='playwright-created' and a['at']>t['at'] and a['id']!=t['id']),None)
   before=[x for x in rss if x[0]<=t['at']];after=[x for x in rss if x[0]>t['at']]
   outarm['terminations'].append({'when':t,'close':close,'replacement':create,'before':before[-1] if before else None,'firstAfter':after[0] if after else None,'samplesFirst15s':[x for x in after if x[0]-t['at']<=15000]})
  arms[arm]=(outarm,keys,rows)
 assert arms['natural'][1]==arms['pending'][1]
 a,b=arms['natural'][2],arms['pending'][2]
 assert all(set(x['sample']['ids'])==set(y['sample']['ids']) for x,y in zip(a,b))
 out[id]={'members':len(z.namelist()),'natural':arms['natural'][0],'pending':arms['pending'][0],'paintCountDiffs':[{'case':i,'name':x['sample']['name'],'zoom':x['sample']['zoom'],'natural':x['sample']['painted'],'pending':y['sample']['painted']} for i,(x,y) in enumerate(zip(a,b)) if x['sample']['painted']!=y['sample']['painted']]}
pathlib.Path('coverage-analysis.json').write_text(json.dumps(out,indent=2)+'\n')
for id,v in out.items():
 print(id,v['members'],len(v['natural']['terminations']),len(v['pending']['terminations']),v['paintCountDiffs'])
