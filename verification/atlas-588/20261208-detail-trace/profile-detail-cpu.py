import collections,json,sys
d=json.load(open(sys.argv[1]));out=[]
for t in d['detailTrace']:
 if t['label']!='detail-plus-one':continue
 c=t['cpu'];click=next(v['ts'] for v in t['events'] if v['name']=='ATLAS:trusted-detail-click')
 nodes={x['id']:x for x in c['nodes']}
 parents={k:v['id'] for v in nodes.values() for k in v.get('children',[])}
 dd=collections.Counter(); by=collections.defaultdict(collections.Counter);cursor=c['startTime']; n=0;tot=0
 def tag(i):
  f=nodes[i]['callFrame'];file=f['url'].split('/')[-1].split('?')[0]
  return (f['functionName'] or '(anonymous)',file,f['lineNumber']+1,f['columnNumber']+1)
 for s,delta in zip(c['samples'],c['timeDeltas']):
  cursor+=delta
  rel=(cursor-click)/1000
  if rel<0 or rel>=150: continue
  n+=1;tot+=delta
  k=tag(s)
  dd[k]+=delta
  by[int(rel//25)*25][k]+=delta
 report=dict(r=t['repeat'],click_offset_ms=round((click-c['startTime'])/1000,2),sample_count=n,sample_delta_ms=round(tot/1000,2),total=[[k,round(v/1000,2)]for k,v in dd.most_common(25)],bins={i:[[k,round(v/1000,2)]for k,v in vv.most_common(12)]for i,vv in by.items()})
 out.append(report)
 print(report)
open('detail-cpu-profile-summary.json','w').write(json.dumps(out,indent=2)+'\n')
