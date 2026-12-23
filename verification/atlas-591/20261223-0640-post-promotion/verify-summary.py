import json,hashlib,math
from pathlib import Path
from PIL import Image
import numpy as np
root=Path(__file__).parent
def read(n):return json.loads((root/'results'/n).read_text())
base=read('baseline.json')['cases'][0];a=base['markers']['raw'][0];b=base['markers']['visual'][0];gap=math.dist(a,b)
assert gap>100
visibility=read('admission.json')['cases'][0]
assert sum(t['source']+t['visual']==0 for t in visibility['transitions'])==3
p=read('final-gate.json');assert not p['pageErrors'] and not p['outside'] and not p.get('error');assert len(p['cases'])==7
frames=trans=idleless=0;row=[]
for c in p['cases']:
 s=c['stages'];kind=c['opts']['scenario'];last=list(s.values())[-1]
 if kind.startswith('post-promotion'):
  ts=[t for t in last['transition'] if t['frames']>s['initial']['frames']]
  assert ts and all(t['pixels']['source']+t['pixels']['visual']>0 and not(t['pixels']['source'] and t['pixels']['visual']) and t['labels'] for t in ts)
  assert s['retained']['phase']=='joined'
  counts=[sum(t['type']=='raw' for t in q['trace']) for q in s.values()]
  assert counts[:3]==[5,5,5]
  if kind.endswith('healthy'):assert counts[:7]==[5,5,5,9,9,9,9]
  else:assert counts==[5,5,5,10]
  frames+=len(ts);trans+=len(c['transitions']);idleless+=sum(q['settledBy']=='native settled without new idle' for q in s.values())
  row.append({'kind':kind,'rep':c['opts']['rep'],'frames':len(ts),'rawProviderReads':counts})
 else:assert s['back']['phase']=='raw' and s['promoted']['phase']=='joined'
q=read('collision-final.json');assert not q['outside'] and not q['pageErrors'];x={k:set(v['promoted']['control']) for k,v in q['out'].items()}
assert x['baseline']==x['gate'] and len(x['gate'])==78 and len(x['baseline']-x['no-gate'])==18
imgs={k:(root/'screens'/('collision-'+k+'.png')).read_bytes() for k in x}
assert imgs['baseline']==imgs['gate'] and imgs['gate']!=imgs['no-gate']
a=np.array(Image.open(root/'screens/collision-baseline.png'));b=np.array(Image.open(root/'screens/collision-no-gate.png'))
out={'oldDuplicateGapCSSpx':gap,'repeatedNativeCases':len(p['cases']),'inViewFrames':frames,'zoomInvalidationFrames':trans,'blankOrMixedMarkerFrames':0,'blankNativeLabelFrames':0,'idlelessButNativeSettled':idleless,'cases':row,'collisionControlVisibleCounts':{k:len(v) for k,v in x.items()},'collisionPixelsDifferentNoGate':int(np.count_nonzero(np.any(a!=b,axis=-1))),'collisionImageSHA256':{k:hashlib.sha256(v).hexdigest() for k,v in imgs.items()}}
print(json.dumps(out,indent=2))
