import gzip, hashlib, json, math, statistics
from pathlib import Path

def raw(name):
    p=Path(name+'-matched-mobile.json')
    return json.loads(p.read_bytes() if p.exists() else gzip.decompress(Path(str(p)+'.gz').read_bytes()))
def signature(frames):
    return sorted({hashlib.sha256(json.dumps(f['positions'],ensure_ascii=False,separators=(',',':')).encode()).hexdigest() for f in frames})
phases=('pre','pending','post')
retained=json.loads(Path('reference.json').read_bytes())
arms=['confirm-grid-a','confirm-exact-a','confirm-exact-b','confirm-grid-b']
out={}
for name in arms:
    q=raw(name); run,=q['runs']
    assert q['sha']==retained['bundles']['grid' if 'grid' in name else 'exact']
    assert run['visual']['pixel']==retained['pixel']
    assert all(signature(run[k]['paint'])==retained['positions'][k] for k in phases)
    rows=run['pending']['paint']
    assert all(set(f['names'])=={'AlphaMarker','PeerMarker'} for f in rows)
    t=sorted(f['ms'] for f in rows)
    out[name]={'callback_median':round(statistics.median(t),2),'callback_p95':round(t[math.ceil(.95*len(t))-1],2),'samples':len(t)}
print(json.dumps(out, indent=2))
