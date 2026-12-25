"""Recover logged decoder input identities from verified immutable reference index."""
import json,sys,collections
from pathlib import Path
index={x['key']:x for x in json.load(open(sys.argv[1]))['tiles']}
bysize=collections.defaultdict(list)
for t in index.values():bysize[t['bytes']].append(t['key'])
for name,path in zip(['healthy','failure'],sys.argv[2:]):
 p=Path(path);events={}
 def gather(r):
  for e in r.get('pageProgress',{}).get('events',[]):
   if e['seq'] in events:assert events[e['seq']]==e
   events[e['seq']]=e
 for c in map(json.loads,(p/'case-witness.ndjson').open()):gather(c['runner'])
 if (p/'idle-witness.json').exists():
  i=json.load(open(p/'idle-witness.json'))
  if isinstance(i.get('runner'),dict):gather(i['runner'])
 ordered=sorted(events.values(),key=lambda x:x['seq'])
 tile_start={e['id']:e['key'] for e in ordered if e['kind']=='tile-start'}
 terminal={e['id']:e for e in ordered if e['kind'] in ('decode-end','decode-error')}
 starts=[e for e in ordered if e['kind']=='decode-start']
 rows=[]
 for e in starts:
  choices=bysize[e['bytes']];end=terminal.get(e['id'])
  assert choices and end
  adjacent=events.get(end['seq']+1,{})
  adjacent_key=tile_start.get(adjacent.get('id')) if adjacent.get('kind')=='tile-end' and adjacent.get('bytes')==end.get('bytes') and end['kind']=='decode-end' else None
  if len(choices)==1:
   key=choices[0];method='unique-compressed-size'
   # If observed adjacent terminal gives a known different key, do not infer mapping.
   assert adjacent_key is None or adjacent_key==key,(e,adjacent_key,key)
  else:
   assert adjacent_key in choices,(e,choices,adjacent_key)
   key=adjacent_key;method='adjacent-tile-completion-and-size'
  rows.append({'seq':e['seq'],'jobId':e['id'],'key':key,'method':method,'offsetMs':e['at']-starts[0]['at'],'compressedBytes':e['bytes'],'sha256':index[key]['sha256'],'observedDecodeMs':end['at']-e['at'],'originalTerminal':end['kind'],'observedDecodedBytes':end.get('bytes') if end['kind']=='decode-end' else None})
 print(name,'jobs',len(rows),'unique tiles',len({x['key'] for x in rows}),'duration',rows[-1]['offsetMs'],'ambiguous resolved',sum(x['method']!='unique-compressed-size' for x in rows),'errors',sum(x['originalTerminal']=='decode-error' for x in rows))
 Path('workload-'+name+'.json').write_text(json.dumps(rows,indent=2)+'\n')
