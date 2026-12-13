"""Classify exact synthetic painted evidence instead of eyeballing whole labels."""
import json, sys
from pathlib import Path
from PIL import Image
import numpy as np

root=Path(sys.argv[1])
def path(arm, index): return root/arm/f'station-{index}.png'
def pixels(arm, index): return np.array(Image.open(path(arm,index)).convert('RGB'),dtype=np.int32)
def mask(img, rgb): return ((img-np.array(rgb))**2).sum(2)<45**2
def green(img): return mask(img,[39,255,122])
def marker(img): return mask(img,[227,23,71])
def receipts(arm): return json.loads((root/arm/'receipt.json').read_text())
def shifts(arm):
    ds=receipts(arm)[:5]; a=ds[0]
    return [[round(d['dx']-a['dx'],5),round(d['dy']-a['dy'],5)] for d in ds]
def preserved(arm):
    blank=marker(pixels(arm,5)); assert blank.sum()>0
    return [int((marker(pixels(arm,i))&blank).sum()) for i in range(5)]
def match(arm1,arm2):
    return all(np.array_equal(pixels(arm1,i),pixels(arm2,i)) for i in range(6))
def overlap(arm):
    # Follow the same colored pixels: a drop in centroid is not an origin move.
    empty,suffix=[pixels(arm,i) for i in (0,3)]
    a,b=green(empty),green(suffix)
    lost=a&~b; added=b&~a
    violet=np.array([128,83,238])
    av=empty[lost]; bv=suffix[lost]
    diff=bv-av; span=violet-av
    alpha=(diff*span).sum(1)/(span*span).sum(1)
    fit_error=np.linalg.norm(diff-alpha[:,None]*span,axis=1)
    held=int(a.sum()); culled=int(lost.sum()); new=int(added.sum())
    assert new==0 and culled>0 and np.all((alpha>0)&(alpha<1.05))
    assert np.max(fit_error)<8, fit_error
    return {"originalStrongNativeInk": held,"overdrawnNativeInk":culled,"newNativeInk":new,
            "maxPurpleBlendResidualRgb":round(float(np.max(fit_error)),3)}

data={}
assert match('stock/digits','prior/digits'), 'previous experiment should not change old digits'
for case in ('plain','mixed'):
    assert match('prior/'+case,'full/'+case), case
for case in ('punct','digits'):
    i0=shifts('prior/'+case); i1=shifts('layout-only/'+case); i2=shifts('full/'+case)
    assert max(abs(y) for _,y in i0)==48
    assert any(abs(x)>=20 or abs(y)>=20 for x,y in i1)
    assert i2==[[0.0,0.0]]*5
    assert preserved('full/'+case)==[32]*5
    data[case]={"previousCandidateDeltaCssPx":i0, "sharedSpanOnlyDeltaCssPx":i1,
                "independentBasisAndLocalFrameDeltaCssPx":i2,
                "preservedLayoutSuffix":overlap('coupled/'+case+'/colored')}
for v in ('colored','authored'):
    before=preserved('guard/full/'+v); after=preserved('guard/full-marker/'+v)
    assert after==[120]*5, (v,after)
    assert min(before)<90
    data['markerGuard-'+v]={"strongMarkerPixelsBefore":before,"strongMarkerPixelsAfter":after,
                          "figureUsesSecondSite":True,"movementByChoosingDifferentValidAnchorAllowed":True}
print(json.dumps(data,indent=2))
