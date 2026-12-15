from fontTools.ttLib import TTCollection,TTFont
from hashlib import sha256
import json
def check(p,digest):
 assert sha256(open(p,'rb').read()).hexdigest()==digest
check('sans.zip','06cc3f0c5b24c4cc871e29660b163a2f030921ca72f91963bb82895725012c8c')
check('CJKFont1UnicodeSans-Regular.ttc','9b8e0767ece4d3cb586ec76e4c3117b97a99c95e38e2a93e4c97aa0ce99d7e5d')
c=TTCollection('CJKFont1UnicodeSans-Regular.ttc',lazy=True,recalcTimestamp=False,recalcBBoxes=False)
out={}
for code,i in [('SC',2),('TC',3)]:
 f=c.fonts[i]
 name=f'preview-{code}.otf'
 f.save(name,reorderTables=False)
 with TTFont(name,lazy=True) as g:
  tabs=('cmap','CFF ','GSUB','GPOS','hmtx','vmtx','name')
  assert all(f.reader[t]==g.reader[t] for t in tabs)
  assert g['name'].getDebugName(1)==f'CJKFont1 Unicode Sans {code} Part 1'
  keys=(0x31350,0x6ce8,0x666e,0x901a)
  cmap=g.getBestCmap()
  variations={}
  for t in g['cmap'].tables:
   if t.format==14:
    for v,pairs in t.uvsDict.items():
     for b,gl in pairs:
      if b in keys:
       variations[f'{b:X}+{v:X}']=gl
  out[code]=dict(ttcIndex=i,file=name,sha256=sha256(open(name,'rb').read()).hexdigest(),tableSha256={t:sha256(g.reader[t]).hexdigest() for t in tabs},nominal={f'{k:X}':cmap[k] for k in keys},variations=variations)
print(json.dumps(out,indent=2))
