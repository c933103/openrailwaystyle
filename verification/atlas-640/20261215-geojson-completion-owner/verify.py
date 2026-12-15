from pathlib import Path
import json

def read(name):
    return {r['arm']:r for line in Path(name+'.jsonl').read_text().splitlines() if (r:=json.loads(line))}

for v in ('stock','simple','guard'):
    rows=read(v)
    assert len(rows)==5, v
    for k,r in rows.items():
        p=r['phaseChecks']
        expect=[201,203,4] if k=='replace-twice' else [101,103,4]
        if v=='guard':
            assert p['noOldAfterReplacement'] and p['staleInkFrames']==0 and r['earlyTileEvents']==[]
        if v=='stock':
            assert p['staleInkFrames']>0
        if k.startswith('old-first'):
            assert r['afterFarReturn']==expect
            assert len(r['earlyTileEvents'])==(v!='guard')
            if v!='guard':
                assert r['earlyTileEvents'][0]['state']==('loaded' if v=='stock' else 'loading')
        elif v=='stock':
            assert r['afterFarReturn']==[1,2,3,4]
        else:
            assert r['afterFarReturn']==expect
        assert r['far']==[] and not r['blocked']
        print(v,k,p['staleInkFrames'],len(r['earlyTileEvents']),r['afterFarReturn'])
for v in ('stock','guard'):
    rr=read(v+'-readd')
    assert len(rr)==2
    for k,r in rr.items():
        assert r['phaseChecks']['noOldAfterReplacement'] and r['afterFarReturn']==[101,103,4]
        print(v,k,'passed')
assert len(read('outcomes'))==7
def cold(v):
    return {(r['type'],r['layout'],r['arm']): (r['last'],sorted(r['source'])) for l in Path(v+'-cold.jsonl').read_text().splitlines() if (r:=json.loads(l))}
s,g=cold('stock'),cold('guard')
assert len(s)==20 and s==g
print('Cold/no update: 20 matched pairs; worker result transitions: 7 checked.')
