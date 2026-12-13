"""Select output PNGs, measure protected painted pixels, and hash original pixels."""
from pathlib import Path
from PIL import Image
import numpy as np
import json,sys,hashlib
src,dst=map(Path,sys.argv[1:3])
groups=[('before','results/prior'),('before-wide','results/prior-other'),('no-marker-before','results/absent-old'),
        ('envelope','result-correct/normal'),('envelope-wide','result-correct/other'),('envelope-no-alternative','result-correct/only'),
        ('envelope-no-marker','result-correct/absent'),('single-name','result-correct/plain'),
        ('glyphs','result-glyphs/normal'),('glyphs-wide','result-glyphs/other'),('glyphs-no-alternative','result-glyphs/only'),
        ('glyphs-no-marker','result-glyphs/absent'),('glyphs-single-name','result-glyphs/plain'),
        ('collision-before','blockers/before'),('collision-envelope','blockers/envelope'),('collision-glyphs','blockers/glyphs'),
        ('collision-outer-before','blockers-offset/before'),('collision-outer-envelope','blockers-offset/envelope'),
        ('collision-outer-glyphs','blockers-offset/glyphs')]
rows={}
def mask(a,t): return ((a-t)**2).sum(axis=2)<45**2
def same(a,b): return np.array_equal(a,b)
for name,sub in groups:
    source=src/sub
    rec=json.loads((source/'receipt.json').read_text())
    dest=dst/name;dest.mkdir(parents=True,exist_ok=True)
    images=[np.array(Image.open(source/f'station-{i}.png').convert('RGB'),dtype=np.int32) for i in range(7)]
    anchor=[r['native']['anchors'] for r in rec]
    marker=[mask(z,[227,23,71]) for z in images]
    norm=marker[6]
    rows[name]=[{'scenario':i,'paintedMarker':int(m.sum()),'markerPixelsLost':int((norm&~m).sum()),
      'markerPixelsChanged':int((norm&(np.any(images[6]!=im,axis=2))).sum()),
      'traditionalPixels':int(mask(im,[39,255,122]).sum()),
      'companionPixels':int(mask(im,[128,83,238]).sum()),
      'anchor':anchor[i], 'inspectorLabelCount':rec[i]['native']['hits'], 'blockers':rec[i]['native'].get('blockers'),
      'fullRgbSha256':hashlib.sha256(im.astype(np.uint8).tobytes()).hexdigest()}
      for i,(m,im) in enumerate(zip(marker,images))]
    for i,im in enumerate(images):
        # Evidence is a fixed exact-pixel crop that includes all relevant map ink.
        # Full canvas hashes are retained in measurement rows to make replays comparable.
        Image.fromarray(im[188:370,165:675].astype(np.uint8)).save(dest/f'station-{i}.png',optimize=True)
    (dest/'receipt.json').write_text(json.dumps(rec,ensure_ascii=False,separators=(',',':'))+'\n')
assert [i['markerPixelsLost'] for i in rows['before']]==[0,15,0,0,5,15,0]
assert [i['markerPixelsLost'] for i in rows['before-wide']]==[0,47,0,0,0,47,0]
for mode in ('envelope','envelope-wide','glyphs','glyphs-wide','single-name','glyphs-single-name'):
    assert not any(v['markerPixelsLost'] for v in rows[mode]), (mode,rows[mode])
    assert [v['inspectorLabelCount'] for v in rows[mode]]==[1]*6+[0], (mode,rows[mode])
for mode in ('envelope','glyphs'):
    assert all(rows['before'][i]['fullRgbSha256']==rows[mode][i]['fullRgbSha256'] for i in (0,3))
for mode in ('envelope-no-marker','glyphs-no-marker'):
    assert all(a['fullRgbSha256']==b['fullRgbSha256'] for a,b in zip(rows['no-marker-before'],rows[mode])), mode
for mode in ('envelope-no-alternative','glyphs-no-alternative'):
    assert not any(v['markerPixelsLost'] for v in rows[mode]), (mode,rows[mode])
    assert rows[mode][1]['inspectorLabelCount']==rows[mode][5]['inspectorLabelCount']==0, mode
assert all(v['blockers']==2 for k,vs in rows.items() if k.startswith('collision-') for v in vs)
assert rows['collision-outer-before'][1]['markerPixelsLost']==15
for mode in ('collision-outer-envelope','collision-outer-glyphs'):
    assert not any(v['markerPixelsLost'] for v in rows[mode]), (mode,rows[mode])
(dst/'measurements.json').write_text(json.dumps(rows,indent=2)+'\n')
for g,rs in rows.items(): print(g,[(r['paintedMarker'],r['markerPixelsLost'],r['markerPixelsChanged'],r['anchor'],r['inspectorLabelCount'],r['blockers']) for r in rs])
