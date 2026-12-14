import gzip, hashlib, json, math, statistics
from pathlib import Path

def read(name):
    f=Path(name+'-matched-mobile.json')
    return json.loads(f.read_bytes() if f.exists() else gzip.decompress(Path(str(f)+'.gz').read_bytes()))
def sig(frame):
    return hashlib.sha256(json.dumps(frame['positions'],ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
def aggregate(data):
    coords={}
    stats={}
    for phase in ('pre','pending','post'):
        blocks=[r[phase]['paint'] for r in data['runs']]
        coords[phase]=sorted({sig(frame) for block in blocks for frame in block})
        rows=[]
        for block in blocks:
            times=sorted(f['ms'] for f in block)
            row={'frames':len(block),'callback_median_ms':statistics.median(times),'callback_p95_ms':times[math.ceil(.95*len(times))-1]}
            text=[f['phaseTimes']['text'] for f in block if f['phaseTimes'] and f['phaseTimes'].get('text')]
            if text: row['instrumented_medians']={k:round(statistics.median(f[k] for f in text),3) for k in text[0]}
            names={'AlphaMarker','PeerMarker'} if phase!='post' else {'BetaMarker','PeerMarker'}
            assert all(names==set(f['names']) for f in block),(phase,block[0]['names'])
            rows.append(row)
        stats[phase]=rows
    settled=[r['visual'] for r in data['runs']]
    return {'sha':data['sha'],'coordinates':coords,'metrics':stats,'returned_pending':settled}
names=['exact','split','width','grid','reverse-width','reverse-exact']
out={name:aggregate(read(name)) for name in names}
first=out['exact']
for name,value in out.items():
    assert value['coordinates']==first['coordinates'],name
    assert all(q==first['returned_pending'][0] for q in value['returned_pending']),name
print(json.dumps({'same_distinct_ordered_text_coordinate_sets':{k:len(v) for k,v in first['coordinates'].items()},
 'same_returned_pending':{k:v for k,v in first['returned_pending'][0].items() if k!='positions'},
 'measured':{name:{k:q[k] for k in ('sha','metrics')} for name,q in out.items()}},indent=2))
