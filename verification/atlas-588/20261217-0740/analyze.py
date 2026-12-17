import json,statistics as st
from pathlib import Path
for order in ('forward','reverse'):
 p=json.loads(Path(order+'.json').read_text()); assert all(not c['external'] for c in p['cases'])
 for width in (900,390):
  a,b=[next(c['stages'] for c in p['cases'] if c['width']==width and c['arm']==arm) for arm in ('stock','next')]
  da=a['results']; db=b['results']
  for x,y in zip(da,db,strict=True):
   assert all(x[k]==y[k] for k in ('counts','rails','marks','labelLayers','reqs','pixels','unsupported')) and all(x[k]>0 for k in ('rails','marks'))
  assert da[0]['pixels']==da[2]['pixels']==da[-1]['pixels']
  for name in a['motion']:
   src=a['motion'][name]; dst=b['motion'][name]; assert src['samples']==dst['samples']
   ar=src['timings']; br=dst['timings']
   assert len(ar)==len(br)==40 and [v['counts'] for v in ar]==[v['counts'] for v in br]
   def measure(t):
    metrics={m:[x['stage'][m] for x in t] for m in t[0]['stage']}
    metrics['total']=[x['cpuMs'] for x in t]
    metrics['labelUpper']=[x['stage']['labels']+x['stage']['layoutOrder'] for x in t]
    metrics['labelZeroTotal']=[x['cpuMs']-x['stage']['labels']-x['stage']['layoutOrder'] for x in t]
    metrics['lineZeroTotal']=[x['cpuMs']-x['stage']['line'] for x in t]
    metrics['textZeroTotal']=[x['cpuMs']-x['stage']['textDraw'] for x in t]
    metrics['otherResidual']=[x['cpuMs']-sum(x['stage'].values()) for x in t]
    assert min(metrics['otherResidual'])>=-0.15
    return {k:round(st.median(v),2) for k,v in metrics.items()}
   print(json.dumps(dict(version=p['engine'],order=order,width=width,pose=name,stock=measure(ar),candidate=measure(br)),sort_keys=True))
