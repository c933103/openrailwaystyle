import json,sys
from pathlib import Path
src=Path(sys.argv[1]); dst=Path(sys.argv[2]);dst.mkdir(exist_ok=True)
for p in sorted(src.glob('timeline-*.json')):
 a=json.loads(p.read_bytes())['traceEvents']
 # Retain every profiler event/sampling clock and the witness-clock anchors;
 # other Chrome trace categories are not inputs to the published analysis.
 keep=[x for x in a if x['name'] in {'Profile','ProfileChunk','thread_name'} or x['name'].startswith('atlas-profile:')]
 for e in keep:
  # Remove ancillary stacks and line/column hit histories that do not enter the analysis.
  if e['name']=='ProfileChunk':
   d=e['args']['data']
   for k in ('columns','lines','source'):d.pop(k,None)
   d['cpuProfile'].pop('trace_ids',None)
  f=e.get('args',{}).get('data',{}).get('cpuProfile',{}).get('nodes',[])
  for n in f:
   for k in ('bailoutReason','positionTicks'):n.pop(k,None)
 (dst/p.name).write_text(json.dumps({'traceEvents':keep},separators=(',',':')))
 s=src/p.name.replace('timeline-','sample-chromium-')
 q=json.loads(s.read_text()); q.pop('observation',None)
 (dst/s.name).write_text(json.dumps(q,separators=(',',':')))
