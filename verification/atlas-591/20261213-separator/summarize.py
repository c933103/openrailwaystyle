import json,sys
from pathlib import Path
from PIL import Image
out=Path(sys.argv[1])
report={}
def read(stem): return json.loads((out/(stem+'.json')).read_text())
def rot(row): return [p for p in row['frame'] if p['rotated']]
def green(path):
    image=Image.open(path).convert('RGB')
    pixels=image.get_flattened_data() if hasattr(image,'get_flattened_data') else image.getdata()
    return sum((r-39)**2+(g-255)**2+(b-122)**2<55**2 for r,g,b in pixels)
for engine in ('chrome','ff'):
    layout=read(engine+'-layout')
    totals={}
    for name,word in [('mvs','ᠠᠨ\u180eᠠ'),('legacy','ᠲᠠᠪ\u202fᠠᠨ'),('punct',None)]:
        a,b=[f'{engine}-{name}-{variant}-center' for variant in ('control','fixed')]
        x,y=read(a),read(b)
        assert len(x)==len(y)==6
        assert all({k:l['marker'][k] for k in ('x','y','n')}=={k:r['marker'][k] for k in ('x','y','n')} and l['text']==r['text'] for l,r in zip(x,y))
        assert not x[-1]['frame'] and not y[-1]['frame']
        n=[len(rot(row)) for row in x]; m=[len(rot(row)) for row in y]
        if word:
            assert all(v>1 for v in n[:4]),n
            assert m[:4]==[1]*4,m
            assert all(rot(z)[0]['text']==word for z in y[:4])
            assert len({round(rot(z)[0]['x'],4) for z in y[:4]})==1
            assert not y[4]['frame']
            if engine=='ff' and name=='legacy': assert x[4]['frame']
            else: assert not x[4]['frame']
            for stem in (a,b): assert green(out/stem/'station-0.png')>0
        else:
            assert x==y
            for i in range(6): assert (out/a/f'station-{i}.png').read_bytes()==(out/b/f'station-{i}.png').read_bytes()
        totals[name]={'stockColumns':n,'candidateColumns':m,'marker_pixels':x[0]['marker']['n'],
          'stock_green_pixels':green(out/a/'station-0.png'),'candidate_green_pixels':green(out/b/'station-0.png'),'stock_multiline_rail_ink':x[4]['marker']['rail'],'candidate_multiline_rail_ink':y[4]['marker']['rail']}
    qa,qb=[f'{engine}-legacy-{variant}-edge' for variant in ('control','fixed')]
    a,b=read(qa)[0],read(qb)[0]
    ac,bc=[a,*a['motion']],[b,*b['motion']]
    assert len(ac)==len(bc)==3
    assert all(r['marker']['n']>=12 for r in [*ac,*bc])
    assert abs(bc[0]['marker']['y']-bc[1]['marker']['y'])>60
    assert [len(rot(r)) for r in bc]==[0,1,0],[(len(rot(r)),r['marker']) for r in bc]
    assert all(len(rot(r))>=2 for r in ac)
    assert rot(bc[1])[0]['text']=='ᠲᠠᠪ\u202fᠠᠨ'
    totals['edge']={'positions':['initial','in','return'],'stockColumns':[len(rot(r)) for r in ac],
       'candidateColumns':[len(rot(r)) for r in bc],'stockMarker':[r['marker'] for r in ac],
       'candidateMarker':[r['marker'] for r in bc],
       'candidateInGreen':green(out/qb/'motion-in.png')}
    assert totals['edge']['candidateInGreen']>0
    if engine=='ff':
        alt=[read('ff-legacy-'+v+'-alternates')[4] for v in ('control','fixed')]
        assert all(r['marker']['n']>=12 for r in alt)
        assert len(rot(alt[1]))==1
        assert rot(alt[1])[0]['text']=='ᠲᠠᠪ\u202fᠠᠨ'
        totals['alternate_anchor_multiline']=[{'marker':r['marker'],'native':rot(r)} for r in alt]
    reports={}
    for k in ['mvs','legacy','longMvs','space','punct','word']:
        t=layout['out'][k]
        data=next(x for x in t['limits'] if x['limit']==(180 if k=='longMvs' else 24))
        reports[k]={'width':round(t['width'],3),'stock':len(data['stock']),'fixed':len(data['fixed']),'stockHeight':round(data['oldHeight'],3),'candidateHeight':round(data['newHeight'],3),'equalsUnconstrainedInk':data['inkEqualsOldWide']}
    report[engine]={'browser':layout['browser'],'mounted':totals,'nativeLayout':reports}
print(json.dumps(report,ensure_ascii=False,sort_keys=True,indent=2))
