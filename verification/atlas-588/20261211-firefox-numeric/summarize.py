import json,statistics,sys
from pathlib import Path
root=Path(sys.argv[1]); runs=[json.loads(p.read_text()) for p in sorted(root.glob('*.json'))]
assert len(runs)==8 and all(r['fixture']==runs[0]['fixture'] for r in runs)
o={'run_count':len(runs),'run_order':[r['variant'] for r in runs],'arms':{},'phases':{}}
for arm in ['baseline','numeric']:
 rr=[r for r in runs if r['variant']==arm]; assert len(rr)==4
 o['arms'][arm]={k:{'samples':v,'median':statistics.median(v),'range':[min(v),max(v)]} for k in
 ['index_ms','first_both_submission_ms','next_animation_callback_ms'] if (v:=[a[k] for a in rr])}
chain=[p['phase'] for p in runs[0]['phases']]
for i,name in enumerate(chain):
 rows=[r['phases'][i] for r in runs]
 assert all(p['phase']==name for p in rows)
 o['phases'][name]={'request_counts':[a['requests'] for a in rows],'request_bytes':[a['bytes'] for a in rows],
     'unique_request_multisets':len({a['requests_sha256'] for a in rows}),'unique_rgba':len({a['pixels_sha256'] for a in rows}),
     'unique_shapes':sorted({(a['rail'],a['station'],a['text']) for a in rows}),
     'unique_camera_fragments':len({a['fragment'] for a in rows}),
     'run_p95_intervals_ms':[a['p95_callback_interval_ms'] for a in rows]}
print(json.dumps(o,indent=2))
