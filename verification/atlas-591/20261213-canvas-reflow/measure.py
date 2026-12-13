import json, sys
from pathlib import Path
from collections import Counter
from PIL import Image
root=Path(sys.argv[1])
core=('base-edge','edge','base-right','right','base-center','center','ffbase-edge','ffedge','ffbase-right','ffright','ffbase-center','ffcenter','near')
data={n:json.loads((root/n/'receipt.json').read_text()) for n in core}
def texts(r):return [i['text'].strip() for i in r['frame']]
def screen(n,i):
 q=root/n/f'crop-{i}.webp'
 if not q.exists():return None
 with Image.open(q) as im:
  colors=Counter(im.convert('RGB').getdata())
  def count(target):return sum(n for rgb,n in colors.items() if sum((x-y)**2 for x,y in zip(rgb,target))<28**2)
  rec=data[n][i]
  assert count((227,23,71))==rec['marker']['n'],(n,i)
  assert (count((39,255,122))>30)==bool(rec['frame']),(n,i)
  return count((39,255,122))
evidence={}
for n,d in data.items():
 assert len(d)==8 and not d[7]['frame']
 assert all(s['marker']['n']==d[-1]['marker']['n'] and s['marker']['rail']>=100 for s in d)
 evidence[n]={'painted':sum(bool(i['frame']) for i in d),'markerPixels':d[-1]['marker']['n'],'inkAt2And3':[screen(n,j) for j in (2,3)]}
 for j in (2,3,7):screen(n,j)
for pre in ('','ff'):
 for n in ('center','edge','right'):
  a,b=data[pre+'base-'+n],data[pre+n]
  for i in range(8):
   if a[i]['frame']:assert a[i]['frame']==b[i]['frame'],(n,i,pre)
  if n=='center':assert a==b
 for n,idx in (('edge',2),('right',3)):
  a,b=data[pre+'base-'+n],data[pre+n]
  assert not a[idx]['frame'] and len(b[idx]['frame'])==3
  assert ' '.join(b[idx]['text'].split())==' '.join(' '.join(texts(b[idx])).split())
  assert [r['rotated'] for r in b[idx]['frame']]==([False,False,True] if idx==2 else [True,False,False])
  assert evidence[pre+n]['inkAt2And3'][idx-2]>0 and evidence[pre+'base-'+n]['inkAt2And3'][idx-2]==0
assert not data['near'][2]['frame'], 'narrow-edge negative control unexpectedly fits'
print(json.dumps(evidence,indent=2))
