"""Analyze actual decoder message lifecycle; doesn't replace original coverage."""
import json,sys,collections
from pathlib import Path
logs=Path(sys.argv[1]).read_text().splitlines()
jobs={}; terms=[]; closes=[]; bad=[]
for line in logs:
 if not line.startswith(('ATLAS_DECODE_JOB ','ATLAS_NATIVE_DECODE_WORKER ','ATLAS_MODULE_WORKER ')):continue
 tag,raw=line.split(' ',1);e=json.loads(raw)
 if tag=='ATLAS_DECODE_JOB':
  key=(e['id'],e['job'])
  if e['kind']=='dispatch':
   if key in jobs:bad.append(('duplicate',key))
   jobs[key]=[e,None]
  elif e['kind']=='settle':
   if key not in jobs or jobs[key][1] is not None:bad.append(('unknown/duplicate settle',key))
   else:jobs[key][1]=e
 if e['kind']=='terminate-requested':terms.append(e)
 if e['kind']=='playwright-closed':closes.append(e)
settled=[(a,b) for a,b in jobs.values() if b is not None]
ok=[(a,b) for a,b in settled if b['ok']]
for a,b in ok:
 if not 0<b['decodedBytes']<=a['maxBytes'] or b['at']<a['at']:bad.append(('range or clock',a,b))
unsettled=[a for a,b in jobs.values() if b is None]
covered_by_close=sum(any(c['id']==a['id'] and c['at']>=a['at'] for c in closes) for a in unsettled)
report={'dispatch':len(jobs),'settled':len(settled),'ok':len(ok),'failure':len(settled)-len(ok),'decodedBytes':sum(b['decodedBytes'] for a,b in ok),'unsettled':len(unsettled),'unsettledCoveredByClose':covered_by_close,'terminations':terms,'closes':closes,'longestMs':max((b['at']-a['at'] for a,b in ok),default=0),'bad':bad}
Path(sys.argv[2]).write_text(json.dumps(report,indent=2)+'\n')
assert len(jobs)>0 and len(ok)>0 and not bad,report
