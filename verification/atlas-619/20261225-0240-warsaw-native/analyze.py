import json,math,collections,datetime
from pathlib import Path
b=Path('17816304487/browser-review/diagnostic-paired')
full=json.loads(Path('17816493670/browser-review/mainline-reference.json').read_text())
synthetic=json.loads(Path('17817445306/mainline-reference.json').read_text())
def p95(a):return sorted(a)[math.ceil(len(a)*.95)-1]
f=[x for x in full['samples'] if x['profile']=='safari']
assert len(full['samples'])==840 and len(full['appSamples'])==18
assert len(synthetic['samples'])==840
result={'generation':full['generation'],'full':{'rows':len(full['samples']),'app':len(full['appSamples']),'timing':full['timing'],'safariP95Ms':p95([x['latencyMs'] for x in f]),'berlinMs':f[227]['latencyMs'],'berlinIds':len(f[227]['ids']),'painted':f[227]['painted']},'arms':{}}
for n in ['fresh-a','predecessors','fresh-b']:
 d=json.loads((b/n/'diagnostic-result.json').read_text()); a=[x for x in d['samples'] if x['profile']=='safari']; assert d['generation']==full['generation']
 assert len(a)==228 and all(all(x[k]==y[k] for k in ('name','projection','zoom','cameraZoom')) for x,y in zip(a,f))
 mismatch=[{'index':i,'actual':x,'standalone':y} for i,(x,y) in enumerate(zip(a,f)) if any(x[k]!=y[k] for k in ('ids','painted'))]
 log=(b/(n+'.log')).read_text(); start=datetime.datetime.fromisoformat(json.loads(log.split('DIAGNOSTIC_IDLE_PLATEAU_BEGIN ')[1].splitlines()[0])['at']).timestamp(); end=datetime.datetime.fromisoformat(json.loads(log.split('DIAGNOSTIC_IDLE_PLATEAU_END ')[1].splitlines()[0])['at']).timestamp()
 assert 29.9<=end-start<=30.2
 rows=[]
 for l in (b/(n+'-process.ndjson')).open():
  r=json.loads(l)
  for p in r.get('processes',[]):
   if p['comm']=='WPEWebProcess':
    if not {'VmRSS','RssAnon'} <= p.get('memory_kib',{}).keys():continue
    g=p.get('rss_mapping_attribution',{}).get('mappingSummary',{}); gr=collections.Counter()
    for x in g.get('allocatorGroups',[]):gr[x['tag']]+=x['Rss']
    if g:assert sum(gr.values())==sum(x['Rss'] for x in g['groups'] if x['kind']=='labeled-anon:malloc')
    rows.append((r['epoch_ns']/1e9-start,p['memory_kib']['VmRSS'],p['memory_kib']['RssAnon'],dict(gr)))
 near=min(rows,key=lambda x:abs(x[0])); maps=[x for x in rows if x[3]]
 assert maps
 result['arms'][n]={'totalCases':len(d['samples']),'matchedSafariCases':len(a)-len(mismatch),'mismatches':mismatch,'safariP95Ms':p95([x['latencyMs'] for x in a]),'berlinMs':a[-1]['latencyMs'],'idleSeconds':round(end-start,3),'rssPeakKiB':max(r[1] for r in rows),'rssIdleStartKiB':near[1],'rssIdleEndKiB':rows[-1][1],'anonStartKiB':near[2],'anonEndKiB':rows[-1][2],'lastMappingSampleSeconds':round(maps[-1][0],3),'lastAllocatorRssKiB':maps[-1][3],'mappingSampleCount':len(maps),'workerRoutes':d['profiles'][-1]['workerRoutes']}
native=json.loads((b/'native-allocator-control.json').read_text());result['native']={'kernel':native['kernel'],'libc':native['libc'],'runs':{}}
for m,rs in native['runs'].items():
 assert len(rs)==3
 result['native']['runs'][m]=[{k:{'mallinfo2':v['mallinfo2'],'allocatorRssKiB':{g['tag']:g['Rss'] for g in v['allocatorGroups']}} for k,v in run.items() if isinstance(v,dict) and 'mallinfo2' in v} for run in rs]
Path('aggregate.json').write_text(json.dumps(result,indent=2)+'\n')
