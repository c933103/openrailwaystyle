import json
from pathlib import Path
rows={(x['lang'],x['order']):x for x in map(json.loads,Path('trial.jsonl').open())}
orders=['baseline','preview','bare-first','pair-first','reject','delay','collision-off','collision-on']
assert set(rows)=={(l,o) for l in ['SC','TC'] for o in orders}
result={}
for l in ['SC','TC']:
    base, positive, warm_b, warm_p, rejected, delayed, coll_base, coll_pair=[rows[l,o] for o in orders]
    for row in (warm_b,warm_p,delayed,coll_pair):
        for i in [0,2,3,5]:
            assert row['glyphs'][i]==base['glyphs'][i]
            assert row['pixels'][i]==base['pixels'][i]
        for i in [1,4]:
            assert row['glyphs'][i]==positive['glyphs'][i]
            assert row['pixels'][i]==positive['pixels'][i]
            assert row['pixels'][i]!=base['pixels'][i]
    for row in (warm_b,warm_p,delayed):
        assert row['pixels'][6]==base['pixels'][6]
        assert row['rendered']==base['rendered']==row['source']
    assert rejected['glyphs']==base['glyphs'] and rejected['pixels']==base['pixels']
    assert rejected['rendered']==base['rendered']
    assert [x[0] for x in coll_base['rendered']]==[1,2,3,4,5,6]
    assert coll_base['rendered']==coll_pair['rendered']
    assert len(coll_pair['source'])==7
    assert all(row['stable'] and not row['external'] and not row['errors'] for row in rows.values())
    result[l]=[{ 'arm':row['order'],'ink':[p['ink'] for p in row['pixels']], 'renderedIds':[x[0] for x in row['rendered']], 'warmedIds':row['first'], 'previewRequests':sum('/preview-' in req for req in row['requests']) } for row in (base,positive,warm_b,warm_p,rejected,delayed,coll_base,coll_pair)]
print(json.dumps(result,indent=2))
