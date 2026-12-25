"""Count wall-clock union only; not summed CPU time or a causal critical path."""
import json,sys,statistics,collections
from pathlib import Path
def merge(intervals):
 out=[]
 for a,b in sorted(intervals):
  if b<=a:continue
  if out and a<=out[-1][1]:out[-1]=(out[-1][0],max(b,out[-1][1]))
  else:out.append((a,b))
 return sum(b-a for a,b in out)
def run(path):
 p=Path(path)
 cases=[json.loads(l) for l in (p/'case-witness.ndjson').open()]
 events={}
 def add(r):
  for x in r.get('pageProgress',{}).get('events',[]):
   if x['seq'] in events:assert events[x['seq']]==x
   else:events[x['seq']]=x
 for c in cases:add(c['runner'])
 if (p/'idle-witness.json').exists():
  i=json.load(open(p/'idle-witness.json'))
  if isinstance(i.get('runner'),dict):add(i['runner'])
 miss=set(range(1,max(events,default=0)+1))-events.keys()
 ordered=sorted(events.values(),key=lambda e:e["seq"])
 gaps=[(x["at"],y["at"]) for x,y in zip(ordered,ordered[1:]) if y["seq"]>x["seq"]+1]
 start={};spans=[];unmatched=[]
 for e in sorted(events.values(),key=lambda e:e['seq']):
  k=e['kind']
  if k=='decode-start':start[e['id']]=e
  if k in ('decode-end','decode-error'):
   s=start.pop(e['id'],None)
   if s:spans.append((s['at'],e['at'],e['kind'],e['id']))
   else:unmatched.append(e['id'])
 rows=[]
 for c in cases:
  a,b=c['timing']['readyStart'],c['timing']['readyEnd']
  union=merge([(max(a,x),min(b,y)) for x,y,kind,id in spans])
  error=merge([(max(a,x),min(b,y)) for x,y,kind,id in spans if kind=='decode-error'])
  sample=c['sample']
  rows.append({'name':sample['name'],'projection':sample['projection'],'zoom':sample['zoom'],'readyMs':b-a,'decodeOverlapMs':union,'errorOverlapMs':error,'latencyMs':sample['latencyMs'],'ids':len(sample['ids']),'expected':len(c['expected']),'gapIntersects':any(x<=b and y>=a for x,y in gaps)})
 def summary(k):
  v=sorted(r[k] for r in rows)
  return {'median':statistics.median(v),'p95':v[(95*len(v)+99)//100-1],'max':max(v)}
 clean=[r for r in rows if not r['gapIntersects']]
 return {'cases':len(rows),'gapFreeCases':len(clean),'gapFreeOverlap50ms':sum(r['decodeOverlapMs']>=50 for r in clean),'gapFreeZeroOverlap':sum(r['decodeOverlapMs']==0 for r in clean),'gapFreeDecodeMedian':statistics.median(r['decodeOverlapMs'] for r in clean),'gapFreeReadyMedian':statistics.median(r['readyMs'] for r in clean),'uniqueEvents':len(events),'missingSequences':len(miss),'unknownDecodeEnds':len(unmatched),'unclosedDecodeJobs':len(start),'decodeJobs':len(spans),'decodeErrors':sum(k=='decode-error' for a,b,k,i in spans),'ready':summary('readyMs'),'decodeOverlap':summary('decodeOverlapMs'),'overlap50ms':sum(r['decodeOverlapMs']>=50 for r in rows),'zeroOverlap':sum(r['decodeOverlapMs']==0 for r in rows),'worst':sorted(rows,key=lambda r:-r['decodeOverlapMs'])[:8],'incomplete': [r for r in rows if r['ids']!=r['expected']]}
if __name__=='__main__':
 result={name:run(path) for name,path in zip(['healthy','failed'],sys.argv[1:])}
 print(json.dumps(result,indent=2))
