from pathlib import Path
from PIL import Image,ImageChops
import hashlib,json,math,statistics
p=Path(__file__).parent
arms=['grey-hollow','grey-dual','red-hollow','red-dual','blue-hollow','blue-dual']
results={}; controls={}; assets={}
for arm in arms:
 d=p/arm; witness=json.loads((d/'witness.json').read_text()); cases={}
 assert witness['providerTiles']>0 and witness['worldUnavailable']>0
 for x in witness['corpus']:
  k=x['key']; m=x['meta']; assert m['loaded'],(arm,k)
  a,b=[Image.open(d/(k+'-'+side+'.png')).convert('RGB') for side in ('marker','rail')]
  for side in ('marker','rail'):
   f=d/(k+'-'+side+'.png'); assets[str(f.relative_to(p))]=hashlib.sha256(f.read_bytes()).hexdigest()
  cx,cy=m['x'],m['y']; ix,iy=math.floor(cx),math.floor(cy)
  back=b.getpixel((ix+8,iy+9))
  part=[]; other=[]
  for u in range(ix-7,ix+8):
   for v in range(iy-7,iy+8):
    marker,under=a.getpixel((u,v)),b.getpixel((u,v))
    diff=sum(abs(c-e) for c,e in zip(marker,under))
    r=sum(abs(c-e) for c,e in zip(under,back))
    if math.hypot(u+.5-cx,v+.5-cy)<3.5: part.append((diff,r))
    elif diff:other.append(diff)
  assert not other,(arm,k,other)
  peakRail=max(y for _,y in part)
  assert (peakRail>100)==(x['offset'] is not None),(arm,k,peakRail)
  region=(ix-7,iy-7,ix+8,iy+8)
  strip=b.crop(region).tobytes(); controls[arm,k]=strip
  cases[k]={'projected':[cx,cy],'nominalDiameterCss':2*(m['radius']+m['stroke']),'contrastMax':max(x for x,y in part),
   'contrastMaxOnRail':max((x for x,y in part if y>60),default=None),'railMax':peakRail,'pixelsAbove42':sum(x>42 for x,y in part),
   'railOffsetCss':x['offset'],'background':x['tone']}
 results[arm]=cases
 assert len(cases)==24
for c in ['grey','red','blue']:
 for k,x in results[c+'-hollow'].items():
  other=results[c+'-dual'][k]
  assert other['projected']==x['projected'] and abs(other['nominalDiameterCss']-x['nominalDiameterCss'])<1e-6
  assert controls[c+'-hollow',k]==controls[c+'-dual',k],(c,k)
def stats(d):
 return {'min':min(d),'max':max(d),'passingGt42':sum(x>42 for x in d),'trials':len(d)}
summary={a:{str(offset):stats([q['contrastMax'] for q in vs.values() if q['railOffsetCss']==offset])
              for offset in (None,0,2.5)} for a,vs in results.items()}
print(json.dumps({'exactMain':'4f2e4803469d08ae243ed7f8ce6a6d08403d1764','reconciledDensityTree':'acc1ed52e80331e4200d1e5eb2e81c2c3f90a419',
 'fixture':'Loopback healthy medium tiles, unavailable world archive; grey, red and blue 1.75 CSS px controlled rail, two backdrops, four CSS alignments, matched rail-only pixels; WebGL Chromium Headless Shell 156.0.8078.4 DPR1. Pixel delta is not a human-legibility standard. Both treatments same nominal marker diameter. No Canvas or upstream provider traffic.',
 'summary':summary,'results':results,'screenshotSHA256':assets},indent=2))
