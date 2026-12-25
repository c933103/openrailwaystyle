"""Eight falsification cases for the witness, against the Node-produced fixture.
The fixture termination is synthetic; the native prefix bytes are real.
"""
from pathlib import Path
import importlib.util,json,sys
p=Path(__file__).resolve().parent
s=importlib.util.spec_from_file_location('c',p/'check-active-pending.py')
m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
l=Path(sys.argv[1]).read_text().splitlines()
r=m.verify(l);assert r['nativeOutputBytes']>0
def edit(kind,fn):
 a=[]
 for line in l:
  k,b=line.split(' ',1);d=json.loads(b)
  if d['kind']==kind:
   d=fn(d)
   if d is None:continue
  a.append(k+' '+json.dumps(d))
 return a
for kind,fn in [
 ('identified-compressed-tile',lambda d:dict(d,sha256='wrong')),
 ('input-paused',lambda d:dict(d,inputOffset=737563)),
 ('input-paused',lambda d:None),
 ('native-read-settled',lambda d:dict(d,chunkBytes=0)),
 ('terminate-requested',lambda d:dict(d,id=2)),
 ('terminate-requested',lambda d:None),
 ('native-read-settled',lambda d:dict(d,done=True)),
 ('native-read-start',lambda d:dict(d,read=d['read']+1))]:
 try:m.verify(edit(kind,fn))
 except (AssertionError,KeyError):pass
 else:raise AssertionError('incorrect acceptance '+kind)
print('positive and eight negative witness controls pass; Node synthetic termination only')
