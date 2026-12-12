from pathlib import Path
from collections import defaultdict
import hashlib,json,sys,statistics
root=Path(sys.argv[1])
def dump(x): return json.dumps(x,sort_keys=True).encode()
def union(s,e,intervals):
    z=[]
    for a,b in sorted((max(s,a),min(e,b)) for a,b in intervals if a<e and b>s):
        if b<=a: continue
        if z and z[-1][1]>=a: z[-1][1]=max(z[-1][1],b)
        else: z.append([a,b])
    return sum(b-a for a,b in z)
def desc(x):
    return {'start':x['ts'],'wall':x['dur'],'thread_cpu':x.get('tdur'),
            'name':x['args'].get('src_func'),'file':x['args'].get('src_file')}
def events(i):
    p=root/f'arm{i}'
    sample=json.loads((p/'sample-chromium-0-webgl.json').read_bytes()); assert not sample['errors']
    matches=defaultdict(dict); roles={}
    tr=json.loads((p/'timeline-0-webgl.json').read_bytes())['traceEvents']
    for x in tr:
        if x['name']=='thread_name':
            roles[(x['pid'],x['tid'])]=x['args']['name']
        if x['name'].startswith('atlas:glyph-'):
            _,stage,id=x['name'].split(':',2)
            if stage in ['glyph-worker-post','glyph-main-receive','glyph-main-handler-start','glyph-main-handler-end','glyph-main-post-return','glyph-worker-receive','glyph-worker-process','glyph-worker-resolved']:
                assert stage not in matches[id]
                matches[id][stage]=x
    assert len(matches)==12,matches.keys()
    rows=[]; evidence=[]
    for id,q in matches.items():
        assert len(q)==8,(id,q.keys())
        a,b=q['glyph-worker-post'],q['glyph-main-receive']
        k=(b['pid'],b['tid'])
        assert roles[k]=='CrRendererMain' and roles[a['pid'],a['tid']]=='DedicatedWorker thread'
        s,e=a['ts'],b['ts']; assert s<=e
        mt=[x for x in tr if x.get('ph')=='X' and (x.get('pid'),x.get('tid'))==k and x.get('name')=='ThreadControllerImpl::RunTask' and x['ts']<e and x['ts']+x['dur']>s]
        # Don't assign the short synchronous work already running in the receiver's own task to pre-task waiting.
        containing=[x for x in mt if x['ts']<=e<x['ts']+x['dur']]
        assert len(containing)==1,(i,id,len(containing))
        recv=containing[0]; end=max(s,recv['ts'])
        prior=[x for x in mt if x is not recv]
        busy=union(s,end,[(x['ts'],x['ts']+x['dur']) for x in prior])
        largest=max(prior,key=lambda x:max(0,min(end,x['ts']+x['dur'])-max(s,x['ts'])),default=None)
        row=dict(id=id,postToReceive=(e-s)/1000,preReceiverTask=(end-s)/1000,priorTaskOverlap=busy/1000,
              uncoveredBeforeTask=(end-s-busy)/1000,insideReceiverTask=(e-end)/1000,
              largestPrior=desc(largest) if largest else None)
        if largest:
            top=sorted({x['name'] for x in tr if (x.get('pid'),x.get('tid'))==k and x.get('ph')=='X'
                  and x.get('dur',0)>=10000 and largest['ts']<=x['ts'] and x['ts']+x['dur']<=largest['ts']+largest['dur']})
            row['longNested']=top
        rows.append(row)
        evidence.extend([*q.values(),*mt])
    gh=sample['glyphLedger']
    return dict(arm=i,fixtureHold=(gh[0][3]-gh[0][2]),traceActorCount=len(rows),
                paths=hashlib.sha256(dump(sorted((x[1],x[2],x[-1]) for x in sample['ledger']))).hexdigest(),
                tileBytes=sum(x[-1] for x in sample['ledger']),tileCount=len(sample['ledger']),
                canvas=hashlib.sha256((p/'webgl-0-cold.png').read_bytes()).hexdigest(),
                milestones=sample['milestones'][0]['first'],rows=sorted(rows,key=lambda x:-x['postToReceive']))
a=[events(i) for i in range(4)];assert len({x['paths'] for x in a})==len({x['canvas'] for x in a})==1
print(json.dumps(a,indent=2))
