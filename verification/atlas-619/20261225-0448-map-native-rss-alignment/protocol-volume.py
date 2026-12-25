import json,sys,hashlib
from pathlib import Path
assert len(sys.argv)==4
expected=['179129a62d856d1854d70626a553e423831f92621fc06b263d2545ce9bdcdf6c','b38952a3cfdafbe0299da26ea8ba75a551e9fd973d466439c367cf819cc3e336']
result={}
for k,p,h in zip(['failure','healthy'],sys.argv[1:3],expected):
 p=Path(p);assert hashlib.sha256(p.read_bytes()).hexdigest()==h
 rs=[json.loads(x) for x in p.open()];ev={}
 for r in rs:
  for e in r['runner']['pageProgress']['events']:
   if e['seq'] in ev:assert ev[e['seq']]==e
   ev[e['seq']]=e
 starts={e['id']:e for e in ev.values() if e['kind']=='tile-start'}
 ends={e['id']:e for e in ev.values() if e['kind'] in ('tile-end','tile-error')};assert starts.keys()==ends.keys()
 assert len(starts)==sum(e['kind']=='tile-start' for e in ev.values())==len(ends)
 rows=[]
 for i,r in enumerate(rs[:210]):
  t=r['timing']['traceEnd']
  done=[e for e in ends.values() if e['at']<=t and e['kind']=='tile-end']
  heart=r['runner']['pageProgress']['latestHeartbeat']
  rows.append({'i':i,'case':[r['sample'][f] for f in ['projection','name','zoom']],'completed':len(done),'returned_bytes':sum(e['bytes'] for e in done),'latest_heartbeat':{f:heart.get(f) for f in ['renderCount','sourceCount','ms']}})
 result[k]={'events':len(ev),'observed_tile_starts':len(starts),'observed_tile_errors':[{'key':starts[e['id']]['key'],'timestamp':e['at']} for e in ends.values() if e['kind']=='tile-error'],'rows':rows}
a,b=[result[k]['rows'] for k in ['failure','healthy']]
assert [r['case'] for r in a]==[r['case'] for r in b]
assert all(b[i]['completed']-a[i]['completed']==1 and b[i]['returned_bytes']-a[i]['returned_bytes']==2679845 for i in range(76,210))
result['paired']={'case_count':210,'after_timeout':134,'per_case_returned_byte_difference':2679845,'per_case_return_count_difference':1}
Path(sys.argv[3]).write_text(json.dumps(result,indent=2)+'\n')
print('common prefix end',a[-1],b[-1])
