"""Confirm the actual native result was delayed and same worker got termination.
This is a diagnostic manipulation receipt, not acceptance."""
import json,sys
from pathlib import Path
log=Path(sys.argv[1]).read_text(errors='replace').splitlines()
events=[]
for line in log:
 for prefix in ['ATLAS_DELAYED_NATIVE_RESULT ','ATLAS_NATIVE_DECODE_WORKER ']:
  if line.startswith(prefix):events.append(json.loads(line[len(prefix):]))
idn=[e for e in events if e['kind']=='identified-compressed-tile']
supp=[e for e in events if e['kind']=='suppressed-native-result']
dg=[e for e in events if e['kind']=='decoded-sha256']
assert len(idn)==len(supp)==len(dg)==1,(idn,supp,dg)
a,b,c=idn[0],supp[0],dg[0]
assert a['id']==b['id']==c['id'] and a['job']==b['job']==c['job']
assert a['key']=='5/16/11' and a['sha256']=='d1b0d89e398b1ce596f67d86bd9fe9753085f6bad87bccad70b95ce894f8e67d'
assert b['decodedBytes']==2114239 and c['sha256']=='03978b73e70cdccd471840d98bebdd34a6b907ee7ee8f2d82136d5a66686d055'
term=[e for e in events if e['kind']=='terminate-requested' and e['id']==a['id'] and e['at']>=b['at']]
assert len(term)==1,term
assert a['at']<=b['at']<=term[0]['at']
r={'identified':a,'actualNativeResult':b,'decodedDigest':c,'terminationRequested':term[0],'note':'Native result returned before pool deadline. Terminate request is not proof of native close.'}
Path(sys.argv[2]).write_text(json.dumps(r,indent=2)+'\n')
print(json.dumps(r))
