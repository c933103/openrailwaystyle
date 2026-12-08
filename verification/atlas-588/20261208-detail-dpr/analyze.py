import json, pathlib, statistics, hashlib
from PIL import Image
root=pathlib.Path(__file__).parent
def ink(p):
    r,g,b=p[:3]
    return b>100 and b-r>=55 and b-g>=35
out=[]
for src in sorted(root.glob('dpr-*.json')):
    q=json.loads(src.read_text())
    assert not any(not a.get('path') for a in q['requests'])
    assert all(row['snapshot']['secure'] for row in q['result'])
    for row in q['motions']:
        stages=[]
        for rec in row['snaps']:
            img=Image.open(root/'png'/(rec['print']+'.png')).convert('RGB')
            w,h=img.size
            # Use 32 unobstructed columns right of the station overlay. Search near
            # the ground-camera center, where the fixture rail is horizontal.
            columns=[int(w*x) for x in [i/1000 for i in range(675,835,5)]]
            widths=[]
            for x in columns:
                seq=[ink(img.getpixel((x,y))) for y in range(int(h*.43),int(h*.57))]
                run=longest=0
                for yes in seq:
                    run=run+1 if yes else 0
                    longest=max(run,longest)
                widths.append(longest)
            # Ignore the blue rail itself and read the body of the isolated label.
            # Local screenshots were visually checked for overlays in this crop.
            points=[(x,y) for y in range(h//2+4,h//2+42) for x in range(int(w*.33),int(w*.67))
                    if (lambda c: max(c)<175 and c[2]-c[0]<70)(img.getpixel((x,y)))]
            glyph=[max(t[i] for t in points)-min(t[i] for t in points)+1 for i in (0,1)] if points else None
            state=rec['state']
            assert state['dpr']==row['dpr']
            st={'level':rec['label'],'cssPx':statistics.median(widths),'range':[min(widths),max(widths)],
                'labelInkBox':glyph,'screen':[w,h],'backing':state['backing'],'zoom':state.get('zoom'),'tilesLoaded':state.get('tilesLoaded'),
                'hash':state['hash'],'view':state.get('label'),'providerReads':rec['reads'],'newRailReads':rec['railReads'],
                'providerBytes':rec['bytes'],'screenSha256':hashlib.sha256(img.tobytes()).hexdigest()}
            # Optional paths transport wide differences, do not count this as whole-site transfer.
            stages.append(st)
        out.append({'renderer':row['renderer'],'viewport':row['viewport'],'deviceScaleFactor':row['dpr'],'stages':stages})
(root/'results.json').write_text(json.dumps(out,indent=2)+'\n')
for row in out:
    a=row['stages']
    print(row['renderer'],row['viewport']['width'],row['deviceScaleFactor'],[x['cssPx'] for x in a],[x['newRailReads'] for x in a],[x['backing'] for x in a],[x['tilesLoaded'] for x in a])
