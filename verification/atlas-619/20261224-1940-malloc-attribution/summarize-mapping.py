import zipfile,json,statistics,collections,datetime,re,bisect,hashlib,sys
from pathlib import Path
z=zipfile.ZipFile(sys.argv[1] if len(sys.argv)>1 else '17793966568.zip')
assert z.testzip() is None
def read(s):return z.read(next(n for n in z.namelist() if n.endswith(s)))
arms={};cases={}
for arm in ['fresh-a','predecessors','fresh-b']:
 rows=[json.loads(l) for l in read(arm+'/completed-cases.ndjson').splitlines()]
 proc=[json.loads(l) for l in read(arm+'-process.ndjson').splitlines()]
 wp=[(r['epoch_ns'],p) for r in proc for p in r.get('processes',[]) if p['comm']=='WPEWebProcess' and 'VmRSS' in p.get('memory_kib',{})]
 marks=[]
 for l in read(arm+'.log').decode(errors='replace').splitlines():
  m=re.search(r'(MAINLINE_CASE_(?:BEGIN|END)|MAINLINE_CAMERA_EVAL_(?:BEGIN|END)) (\{.*\})',l)
  if m:
   try:
    d=json.loads(m[2]);t=datetime.datetime.fromisoformat(d['at'].replace('Z','+00:00')).timestamp();marks.append((t,m[1],d.get('name'),d.get('projection'),d.get('zoom'),d.get('latencyMs')))
   except Exception:pass
 tt=[m[0] for m in marks]
 at=[]
 for t,p in wp:
  a=p.get('rss_mapping_attribution')
  if not a:continue
  m=a['mappingSummary'];g=next(x for x in m['groups'] if x['kind']=='labeled-anon:malloc' and x['perms']=='rw-p')
  total=sum(x['Rss'] for x in m['groups']);i=bisect.bisect_right(tt,t/1e9)
  at.append({'epochNs':t,'rssKiB':p['memory_kib']['VmRSS'],'totalMappingRssKiB':total,'mallocPrivateDirtyKiB':g['Private_Dirty'],'mallocRssKiB':g['Rss'],'mallocMaps':g['maps'],'largestMallocKiB':max([x['metrics']['Rss']for x in m['largestByRss'] if x['kind']=='labeled-anon:malloc'] or [0]),'nearbyMarks':marks[max(0,i-2):i+2]})
 r=[x for x in rows if x['profile']=='safari'];assert all(x['painted']>0 and x['ids'] for x in rows)
 peak=max(wp,key=lambda x:x[1]['memory_kib']['VmRSS'])
 arms[arm]={'allCases':len(rows),'safariCases':len(r),'uniqueWpePids':sorted({p['id']for t,p in wp}),'peakWpeMemoryKiB':peak[1]['memory_kib'],'mappingSamples':at,'safariLatencyP95Ms':sorted(x['latencyMs'] for x in r)[int(.95*(len(r)-1))],'safariLatencyMaxMs':max(x['latencyMs']for x in r),'exit':proc[-1].get('exit')}
 if len(at)>1:
  arms[arm]['mallocShareOfMappedGrowth']=(at[-1]['mallocRssKiB']-at[0]['mallocRssKiB'])/(at[-1]['totalMappingRssKiB']-at[0]['totalMappingRssKiB'])
 cases[arm]=r
a,b,c=(cases[k] for k in ['fresh-a','predecessors','fresh-b'])
pairs={}
for name,x,y in [('fresh-a/predecessors',a,b),('fresh-a/fresh-b',a,c),('predecessors/fresh-b',b,c)]:
 n=min(len(x),len(y));assert all((u['profile'],u['projection'],u['name'],u['zoom'])==(v['profile'],v['projection'],v['name'],v['zoom'])for u,v in zip(x,y))
 pairs[name]={'compared':n,'equalIdentitySets':sum(set(u['ids'])==set(v['ids'])for u,v in zip(x,y)),'exactOrderedIdentity':sum(u['ids']==v['ids']for u,v in zip(x,y)),'equalCameraZoom':sum(u['cameraZoom']==v['cameraZoom']for u,v in zip(x,y)),'equalPaintedCount':sum(u['painted']==v['painted']for u,v in zip(x,y))}
result={'archiveSha256':hashlib.sha256(Path(z.filename).read_bytes()).hexdigest(),'arms':arms,'pairwise':pairs}
print(json.dumps(result,indent=2))
