from pathlib import Path
from PIL import Image
import numpy as np,json,sys
root=Path(sys.argv[1])
def area(img,rgb):
    yy,xx=np.where(((img-rgb)**2).sum(axis=2)<45**2)
    return None if len(xx)==0 else [int(np.min(xx)),int(np.max(xx)),int(np.min(yy)),int(np.max(yy)),len(xx)]
def rows(d):
    ans=[]
    for p in sorted(d.glob("station-*.png")):
        img=np.array(Image.open(p).convert('RGB'),dtype=np.int32)
        ans.append({k:area(img,rgb) for k,rgb in dict(v=[39,255,122],h=[128,83,238],m=[227,23,71]).items()})
        if ans[-1]['v'] and ans[-1]['h']:
            vx=ans[-1]['v']
            _,x=np.where(((img-[128,83,238])**2).sum(axis=2)<45**2)
            ans[-1]['side']=[int((x<vx[0]).sum()),int((x>vx[1]).sum())]
    return ans
base=root/'prior/top/0/0'
control=rows(base)
case_dirs=sorted(root.glob('order/*/*/0'))
result={'control':control,'runs':{}}
for d in case_dirs:
    r=rows(d); result['runs'][str(d.relative_to(root))]=r
    assert len(r)==7 and r[-1]['m']==r[0]['m']
    lost=[r[0]['m'][4]-x['m'][4] for x in r]
    result.setdefault('marker_pixels_lost',{})[str(d.relative_to(root))]=lost
    if d.parent.parent.name=='left':
        assert lost[1]>0 and lost[5]>0 and lost[2]==0 and lost[3]==0, lost
    else:
        assert not any(lost), lost
    assert all(x['v']==r[0]['v'] for x in r[:-1])
    assert r[-1]['v'] is None and r[-1]['h'] is None
    for i in (1,2,4): assert r[i]['side'][0]>20 and r[i]['side'][1]==0,(i,r[i])
    assert r[3]['side'][0]==0 and r[3]['side'][1]>20
    assert min(r[5]['side'])>20
    for i,x in enumerate(r[:-1]):
        src=np.array(Image.open(d/f'station-{i}.png').convert('RGB'),dtype=np.int32)
        first=np.array(Image.open(d/'station-0.png').convert('RGB'),dtype=np.int32)
        def mask(a): return ((a-[39,255,122])**2).sum(axis=2)<45**2
        assert np.array_equal(mask(src),mask(first)),(str(d),i)
    twin=d.parent/'1'
    if twin.exists() and (twin/'receipt.json').stat().st_size:
        plain=rows(twin)
        tagged_receipt=json.loads((d/'receipt.json').read_text())
        plain_receipt=json.loads((twin/'receipt.json').read_text())
        assert len(plain)==7 and all(a['m']==b['m'] for a,b in zip(plain,r))
        blank=np.array(Image.open(d/'station-6.png').convert('RGB'),dtype=np.int32)
        for i in range(7):
            p=np.array(Image.open(twin/f'station-{i}.png').convert('RGB'),dtype=np.int32)
            c=np.array(Image.open(d/f'station-{i}.png').convert('RGB'),dtype=np.int32)
            inkp=np.max(np.abs(p-blank),axis=2)>=12; inkc=np.max(np.abs(c-blank),axis=2)>=12
            if i<6:
                assert (inkp&inkc).sum()>=.95*max(inkp.sum(),inkc.sum()),i
                assert np.all(inkp[((c-[39,255,122])**2).sum(axis=2)<45**2])
            else: assert np.array_equal(p,c)
        result['plain_compared']={'scene':str(d.relative_to(root)),'cases':len(plain_receipt),'single_source_property':True}
if control:
    prior_left=rows(root/'prior/left/0/0')
    assert len(prior_left)==7 and all(x['m']==prior_left[0]['m'] for x in prior_left)
    result['prior_left_marker_pixels']=[x['m'][4] for x in prior_left]
    assert len(control)==7
    assert control[1]['side'][0]==0 and control[1]['side'][1]>20
    assert control[5]['side'][0]==0 and control[5]['side'][1]>20
print(json.dumps(result,indent=2))
