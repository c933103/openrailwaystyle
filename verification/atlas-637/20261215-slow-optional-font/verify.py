import json, statistics
from pathlib import Path
arms=('shared','split-source','split-tile','no-pair')
crops=('independent','ordinary','rail','other')
series={}
pixels={}
for filename,expected_size in (('timing.jsonl',15202540),('timing-shard.jsonl',2464)):
    rows=list(map(json.loads,Path(filename).open()))
    assert {(o['layout'],o['hold'],o['round']) for o in rows}=={(arm,hold,round) for arm in arms for hold in (0,650) for round in range(4)}
    assert len(rows)==32
    for row in rows:
        assert row['external']==row['errors']==[]
        assert {x[0] for x in row['source']}=={1,2,3,4}
        assert any(x==[2,'注' if row['layout']=='no-pair' else '注󠄂'] for x in row['source'])
        assert all(row['found'][c]['featureQuery'] and row['view'][c]['n']>=55 for c in crops)
        if row['layout']=='no-pair': assert not row['fontResource']
        else:
            assert len(row['fontResource'])==1
            assert row['fontResource'][0]['bytes']==expected_size
        mode=row['layout']
        signature=tuple((row['view'][k]['hash'],row['view'][k]['n']) for k in crops)
        if mode in pixels: assert pixels[mode]==signature
        else: pixels[mode]=signature
    series[filename]={}
    for arm in arms[:-1]:
        held=[r for r in rows if r['layout']==arm and r['hold']==650]
        early=[sum(r['found'][c]['first']<r['fontResource'][0]['end'] for r in held) for c in crops]
        assert early==([4,0,0,0] if arm=='shared' else [4,4,4,0])
        series[filename][arm]={'n':len(held),'firstRenderBeforeFontResponseEnd':dict(zip(crops,early)),
         'medianRenderMilliseconds':{c:round(statistics.median(r['found'][c]['first'] for r in held)) for c in crops}}
assert len({x[1][1] for x in pixels.values()})==1  # ordinary label ink
assert len({pixels[k][3] for k in arms[:-1]})==1 and pixels['shared'][3]!=pixels['no-pair'][3]
assert len({x[2] for x in pixels.values()})==1 and len({x[0] for x in pixels.values()})==1
print(json.dumps({'cases':64,'locallyTransmittedFontBytes':[15202540,2464],'settledCropAlphaHashAndColoredInk':pixels,'heldArms':series},indent=2))
