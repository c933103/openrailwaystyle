import collections,hashlib,json,sys
from pathlib import Path
root=Path(sys.argv[1]);output=[];ledger=None
for arm in ['ctl1','lazy1','lazy2','ctl2']:
 d=root/'paired'/arm
 for metric in json.loads((d/'supply.json').read_text()):
  p=d/(metric['trial'].replace('timeline-', 'sample-chromium-'))
  a=json.loads(p.read_text());stages=a.get('stages',a.get('observation',{}).get('stages',[]))
  items=sorted((v[1]+v[2],v[5]) for v in a['ledger'])
  if ledger is None:ledger=items
  assert items==ledger and len(ledger)==40 and sum(b for k,b in ledger)==272358 and not a['errors']
  mark=[{'kind':v['detail']['key'],'elapsed_ms':round(v['duration'],2)} for v in stages if v['name']=='atlas-stage:han-cold-index']
  assert mark and metric['find']['both'] and metric['similarity']['station']==1
  output.append(dict(renderer=metric['mode'],arm=arm,first_both=metric['find']['both'],settled_pixel_witness_similarity=metric['similarity'],index_build=mark))
print(json.dumps(dict(requests=len(ledger),payload_bytes=sum(b for k,b in ledger),ledger_hash=hashlib.sha256(json.dumps(ledger).encode()).hexdigest(),results=output),indent=2))
