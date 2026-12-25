import json,collections,math,pathlib,statistics
from datetime import datetime
base=pathlib.Path('replay/browser-review/diagnostic-paired')
rows={}
def m(v):return round(v/1024,2)
for label in ['fresh-a','predecessors','fresh-b']:
 d=json.loads((base/label/'diagnostic-result.json').read_text());samples=[x for x in d['samples'] if x['profile']=='safari'];assert len(samples)==280
 log=(base/(label+'.log')).read_text();begin=datetime.fromisoformat(json.loads(log.split('DIAGNOSTIC_IDLE_PLATEAU_BEGIN ')[1].splitlines()[0])['at']).timestamp();end=datetime.fromisoformat(json.loads(log.split('DIAGNOSTIC_IDLE_PLATEAU_END ')[1].splitlines()[0])['at']).timestamp()
 assert 29.9<=end-begin<=30.2
 mem=[]
 for r in map(json.loads,(base/(label+'-process.ndjson')).open()):
  for p in r.get('processes',[]):
   if p['comm']=='WPEWebProcess':
    maps=p.get('rss_mapping_attribution',{}).get('mappingSummary');groups={}
    if maps:
     assert sum(g['Rss'] for g in maps['allocatorGroups'])==sum(g['Rss'] for g in maps['groups'] if g['kind']=='labeled-anon:malloc')
     groups={k:sum(g['Rss'] for g in maps['allocatorGroups'] if g['tag']==k) for k in set(g['tag'] for g in maps['allocatorGroups'])}
    mem.append({'t':r['epoch_ns']/1e9-begin,'rss':p['memory_kib']['VmRSS'],'anon':p['memory_kib']['RssAnon'],'groups':groups})
 lis=sorted(x['latencyMs'] for x in samples); at=min(mem,key=lambda p:abs(p['t']));endrow=mem[-1];maps=[x for x in mem if x['groups']];lastmaps=maps[-1]
 assert lastmaps['t']>=15
 rows[label]={'cases':len(samples),'allCases':len(d['samples']),'p95Ms':lis[math.ceil(len(lis)*.95)-1],'lastMs':samples[-1]['latencyMs'],'lastPainted':samples[-1]['painted'],'rssPeakMiB':m(max(x['rss'] for x in mem)),'rssIdleStartMiB':m(at['rss']),'rssIdleEndMiB':m(endrow['rss']),'anonIdleStartMiB':m(at['anon']),'anonIdleEndMiB':m(endrow['anon']),'mapSnapshots':len(maps),'unknownMallocPeakMiB':m(max(x['groups'].get('unknown-malloc-label',0) for x in maps)),'unknownMallocEndMiB':m(lastmaps['groups'].get('unknown-malloc-label',0)),'workerRoutes':d['profiles'][-1]['workerRoutes'],'caseIdentities':[{k:x[k] for k in ['name','projection','zoom','cameraZoom','ids','painted']} for x in samples]}
for label in ('predecessors','fresh-b'):
 r=rows[label];x=rows['fresh-a'];r['identityMatchCount']=sum({k:v for k,v in a.items() if k!='painted'}=={k:v for k,v in b.items() if k!='painted'} for a,b in zip(x['caseIdentities'],r['caseIdentities']));r['paintedCountMatch']=sum(a['painted']==b['painted'] for a,b in zip(x['caseIdentities'],r['caseIdentities']))
for r in rows.values():r.pop('caseIdentities')
d=json.load(open('failure/browser-review/mainline-failure.json')); w=d['runner']; pr=w['pageProgress'];assert not w['pending'] and not w['workerRoutes']['pending'] and not pr['pending']
control={}
for mode in ('cold','transition','prefix'):
 s=json.load(open(f'failure/browser-review/diagnostic-replay/{mode}/diagnostic-result.json'))['samples'];t=s[-1];assert t['ids']==d['expected'];control[mode]={'cases':len(s),'lastMs':t['latencyMs'],'painted':t['painted'],'ids':len(t['ids'])}
out={'paired':rows,'BerlinFailure':{'profile':d['profile'],'projection':d['projection'],'zoom':d['zoom'],'expectedIds':len(d['expected']),'diagnostics':d['diagnostic'],'settledRoutes':w['workerRoutes'],'assetPending':len(w['pending']),'pagePending':len(pr['pending']),'lastHeartbeat':pr['latestHeartbeat'],'lastEvent':pr['events'][-1],'controls':control}}
pathlib.Path('aggregate.json').write_text(json.dumps(out,indent=2)+'\n')
print(json.dumps(out,indent=2))
