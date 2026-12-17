import json,statistics as s
from pathlib import Path
runs={}
for name in ['default-a','big-a','big-b','default-b']:
    p=Path(f'heap-{name}.json')
    d=json.loads(p.read_text()); c=d['cases'][0]; q=c['stages']
    assert not c['external']
    counts=[(r['name'],r['counts'],r['rails'],r['marks'],r['labelLayers'],r['reqs'],r['pixels']) for r in q['results']]
    samples=[(n,r['samples']) for n,r in q['motion'].items()]
    if runs: assert (counts,samples)==(ref_counts,ref_samples),name
    else: ref_counts,ref_samples=counts,samples
    print(name,d['engine'],'heap bytes total:')
    for k in ('before','natural','mounted','unmounted'):print(k,c[k])
    for n,r in q['motion'].items():
        ts=r['timings']
        print(n,'CPU median',round(s.median(t['cpuMs'] for t in ts),2),'JS sample max',max(t['heapBytes'] for t in ts))
        for layer in ts[0]['cache']:
            if 'track' in layer or 'rail' in layer:
                print(layer,{k:sum(t['cache'].get(layer,{}).get(k,0) for t in ts) for k in ('hit','miss','oversize','protected')})
    runs[name]=c
print(len(ref_counts), 'settled hashes plus',sum(len(h) for _,h in ref_samples),'in-motion hashes equal across four runs')
