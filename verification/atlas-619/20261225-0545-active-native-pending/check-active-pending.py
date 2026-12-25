"""Validate a real incomplete native stream, not merely a delayed response.
Closure and later map completion are separate outcomes, not prerequisites.
"""
import json,sys,re
from pathlib import Path
def verify(lines):
    rows=[]
    for line in lines:
        m=re.fullmatch(r'(ATLAS_ACTIVE_NATIVE_PENDING|ATLAS_NATIVE_DECODE_WORKER|ATLAS_MODULE_WORKER) (\{.*\})',line.strip())
        if m:rows.append(dict(source=m[1],**json.loads(m[2])))
    ids=[r for r in rows if r['kind']=='identified-compressed-tile']
    assert len(ids)==1,'target not exactly once'
    target=ids[0]; assert target['sha256']=='d1b0d89e398b1ce596f67d86bd9fe9753085f6bad87bccad70b95ce894f8e67d' and target['key']=='5/16/11' and target['compressedBytes']==737563
    worker,job=target['id'],target['job']
    e=[r for r in rows if r.get('id')==worker and r.get('job')==job]
    term=[r for r in rows if r['kind']=='terminate-requested' and r['id']==worker and r['at']>target['at']]
    assert len(term)==1,'matching terminate request absent'
    term=term[0]
    p=[r for r in e if r['kind']=='input-paused']
    assert len(p)==1 and p[0]['inputOffset']==262144 and p[0]['totalBytes']==737563 and target['at']<=p[0]['at']<term['at'],'partial input not proved'
    reads=[r for r in e if r['kind']=='native-read-start' and r['at']<term['at']]
    settled=[r for r in e if r['kind']=='native-read-settled' and r['at']<term['at']]
    assert reads and settled and any(r['chunkBytes']>0 and not r['done'] for r in settled),'no actual native output'
    assert all(not r['done'] for r in settled),'native stream completed'
    assert sorted(r['read'] for r in reads)==list(range(1,len(reads)+1)) and sorted(r['read'] for r in settled)==list(range(1,len(settled)+1)),'read receipt gap'
    assert len(reads)==len(settled)+1 and reads[-1]['read']==len(reads) and reads[-1]['decodedBytes']>0 and term['at']-reads[-1]['at']>=1000,'no read pending through termination'
    assert not any(r['kind']=='unexpected-native-result' for r in e),'native completed before/after termination'
    closed=[r for r in rows if r['source']=='ATLAS_MODULE_WORKER' and r['kind']=='playwright-closed' and r['id']==worker and r['at']>=term['at']]
    assert len(closed)<=1
    replacement=[r for r in rows if r['source']=='ATLAS_MODULE_WORKER' and r['kind']=='playwright-created' and r['id']!=worker and r['at']>term['at']]
    return {'identified':target,'inputPaused':p[0],'nativeOutputBytes':sum(r['chunkBytes'] for r in settled),'pendingRead':reads[-1],'terminationRequested':term,'playwrightClose':closed[0] if closed else None,'replacementObserved':replacement[0] if replacement else None,'note':'Controlled partial input, not spontaneous native hang.'}
if __name__=='__main__':
    result=verify(Path(sys.argv[1]).read_text().splitlines())
    Path(sys.argv[2]).write_text(json.dumps(result,indent=2)+'\n')
