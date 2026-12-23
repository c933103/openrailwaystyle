import json, sys, zipfile, statistics, math, hashlib
from pathlib import Path
from collections import Counter
from PIL import Image
from io import BytesIO
archive=Path(sys.argv[1] if len(sys.argv)>1 else 'evidence.zip')
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    j=lambda p:json.loads(z.read(p))
    names=z.namelist()
    result={'moving':{},'canvas':{},'dense':{},'densePixels':{},'screens':{}}
    for p in names:
        if p.startswith('moving2-') and p.endswith('strict.json'):
            d=j(p); r=d['records'][0];s=r['transitions'];f=r['pixelFrames'];start=next(i for i,q in enumerate(s) if q['sources']);fi=next(i for i,q in enumerate(f) if q['bottom']>500);k=p.split('/')[0];result['moving'][k]={'queries':len(s),'movingQueries':sum(q['moving'] for q in s),'frames':len(f),'movingFrames':sum(q['moving'] for q in f),'missingAfterFirst':sum(not q['sources'] for q in s[start:]),'minBottom':min(q['bottom'] for q in f[fi:]),'maxTop':max(q['top'] for q in f),'transfers':len(d['transfers']),'lastSources':s[-1]['sources'],'failedTiles':len({q['path'] for q in d['providerRequests'] if q.get('status')==503}),'errors':d['errors']}
        if p in ['firefox/recover/canvas-recover.json','firefox/fail-complete/canvas-fail.json']:
            d=j(p);r=d['records'][0];s=r['samples'];i=next(i for i,v in enumerate(s) if v['hits']);result['canvas'][p.split('/')[1]]={'version':r['browser'],'webgl2':r['nativeContext'],'queries':len(s),'minStrong':min(v['strong'] for v in s[i:]),'maxTexts':max(len(v['text']) for v in s[i:]),'missingHits':sum(not v['hits'] for v in s[i:]),'lastSources':[x['source'] for x in s[-1]['hits']],'failedTiles':len({v['path'] for v in d['providerRequests'] if v.get('status')==503}),'errors':d['errors']}
        if p.split('/')[0] in ['dense-A','dense-B','dense-C','dense-D'] and p.endswith('.json'):
            d=j(p);r=d['records'][1];m=r['movement'];f=m['render'];result['dense'][p.split('/')[0]]={'atomic':r['atomicTransfer'],'endpointIDs':[len(i['ids']) for i in m['segments']],'frames':len(f),'duplicates':sum(bool(q['duplicates']) for q in f),'transfers':len(d['transfers']),'requests':len(d['providerRequests']),'errors':d['errors']}
        if p.startswith('dense-pixel3-') and p.endswith('.json'):
            d=j(p);r=d['records'][1];f=r['movement']['pixel'];result['densePixels'][p.split('/')[0]]={'frames':len(f),'blueZero':sum(q['blueInk']==0 for q in f),'blueAndDarkZero':sum(q['blueInk']==0 and q['dark']==0 and q['ink']==0 for q in f),'segments':[{ 'minBlue':min(q['blueInk'] for q in f if q['seg']==i),'maxBlue':max(q['blueInk'] for q in f if q['seg']==i)} for i in range(4)],'errors':d['errors']}
        if (p.startswith('dense-screens-') or p.startswith('dense-zoom-screens-')) and p.endswith('.json'):
            d=j(p);cap=d['records'][1]['captures']; rows=[]
            for q in cap:
                f=p.split('/')[0]+'/'+q['name']+'.png'
                im=Image.open(BytesIO(z.read(f))).convert('RGB').crop((0,110,900,600));cols=Counter(im.getdata());blue=sum(v for k,v in cols.items() if k[0]<80 and 45<=k[1]<160 and k[2]>160 and k[2]>k[1]+30)
                rows.append({'name':q['name'],'movingBefore':q['before']['moving'],'movingAfter':q['after']['moving'],'zoom':q['after']['zoom'],'blue':blue})
            result['screens'][p.split('/')[0]]=rows
    assert len(result['moving'])==10 and len(result['canvas'])==2 and len(result['dense'])==4 and len(result['densePixels'])==2
    for k,v in result['moving'].items():
        assert v['movingQueries'] and v['movingFrames'] and v['missingAfterFirst']==0 and not v['errors']
        if k.startswith('moving2-neighbor'):assert v['failedTiles']==1 and v['lastSources']==['stationMajor']
        if 'fail-' in k:assert v['failedTiles']==5 and v['lastSources']==['stationMed']
        if k.endswith('-1'):assert v['minBottom']>800 and v['maxTop']==0
    for k,v in result['canvas'].items():
        assert not v['webgl2'] and v['maxTexts']==1 and v['missingHits']==0 and not v['errors']
    assert result['canvas']['fail-complete']['failedTiles']==5
    for v in result['dense'].values():assert v['endpointIDs'][-1]==11 and v['duplicates']==0 and not v['errors']
    print(json.dumps(result,indent=2,ensure_ascii=False))
