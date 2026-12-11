import hashlib,json,sys
from pathlib import Path
w=Path(sys.argv[1]); rows=[]; L=None
for arm in ['baseline1','numeric1','prebuilt1','prebuilt2','numeric2','baseline2','compact1','compact2']:
 p=w/'paired'/arm
 for x in json.loads((p/'supply.json').read_text()):
  a=json.loads((p/x['trial'].replace('timeline-','sample-chromium-')).read_text())
  if not L:L=sorted((v[1]+v[2],v[5]) for v in a['ledger'])
  assert L==sorted((v[1]+v[2],v[5]) for v in a['ledger']) and len(L)==40 and sum(v for k,v in L)==272358 and not a['errors']
  rr=x['find']['both'];assert rr is not None and x['similarity']['station']>=.99
  payloads=a.get('resources',[]); obs=a.get('observation',{})
  stage=a['stages'] if 'stages' in a else obs['stages']
  stage=[v for v in stage if v['name']=='atlas-stage:han-cold-index']
  assert len(stage)==1 and stage[0]['detail']['key']=='zones'
  rows.append(dict(arm=arm,renderer=x['mode'],first_both_ms=rr['witness_ms'],last_negative_ms=rr['previous_ms'],settled=x['similarity'],cold_index_ms=round(stage[0]['duration'],2),module_transfer_bytes=[r['transferSize'] for r in payloads],browser=a['browser']))
print(json.dumps(dict(ledger_sha256=hashlib.sha256(json.dumps(L).encode()).hexdigest(),rows=rows),indent=2))
