import collections as C,hashlib,json,re,sys
from pathlib import Path
root=Path(sys.argv[1]); out=[]
for p in sorted(root.glob('timeline-*.json')):
    a=json.loads(p.read_bytes())['traceEvents']
    filename=p.name.replace('timeline-','sample-chromium-')
    sample=json.loads((root/filename).read_bytes()); n=sample['milestones'][0]['first']
    anchor=next(x for x in a if x['name']=='atlas-profile:init-anchor'); nav=anchor['ts']-1000*anchor['args']['data']['startTime']
    useful=nav+1000*n['now']; cuts=sorted((x['ts'],x['name'].split(':',1)[1]) for x in a if x['name'].startswith('atlas-profile:') and x['name'].split(':')[1] not in ['init-anchor','domcontentloaded-seen']) 
    cuts=[(nav,'before-useful'),(useful,'after-useful')]+cuts
    profiles={x['id']: (x['tid'],x['args']['data']['startTime']) for x in a if x['name']=='Profile'}
    names={x['tid']:x['args']['name'] for x in a if x['name']=='thread_name'}
    nodes=C.defaultdict(dict); chunks=C.defaultdict(list)
    for x in a:
        if x['name']!='ProfileChunk':continue
        q=x['args']['data']; cpu=q['cpuProfile']; ident=x['id']
        nodes[ident].update((n['id'],n) for n in cpu.get('nodes',[]))
        ss=cpu.get('samples',[]); ds=q.get('timeDeltas',[])
        assert len(ss)==len(ds)
        chunks[ident].extend(zip(ds,ss))
    row={'file':p.name,'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'first_poll_ms':round(n['now'],1),'shortest_nonempty_witness':n.get('web') or n.get('flat'),'request_counts':C.Counter(x[0] for x in sample['ledger']),'request_bytes':sum(x[-1] for x in sample['ledger']),'threads':{}}
    for ident, (tid,start) in sorted(profiles.items()):
        nd=nodes[ident]
        if tid==anchor['tid']: worker='renderer-main'
        else:
            us=[str(v['callFrame'].get('url','')) for v in nd.values()]
            worker=next((k for k in ['dem-worker','terrain-3d-worker','track-worker'] if any('/'+k+'.js' in u for u in us)),None)
            if worker is None:worker='maplibre-blob' if any(u.startswith('blob:') for u in us) else 'unattributed'
        def get_stack(k):
            stack=[]
            while k in nd:
                f=nd[k]; stack.append(f['callFrame']); k=f.get('parent')
            return stack
        scopes=C.defaultdict(C.Counter); examples=C.defaultdict(C.Counter); total=0; negative=0; unknown=0
        current=start
        for delta,k in chunks[ident]:
            total+=1; negative+=(delta<0);current+=delta
            if current<nav:continue
            scope=next(label for t,label in reversed(cuts) if current>=t)
            stack=get_stack(k)
            if not stack:unknown+=1;continue
            f=stack[0].get('functionName',''); path=[v.get('functionName','') for v in stack]
            if f in ('(idle)','(program)','(garbage collector)'):tag=f
            elif 'postMessage' in path or 'serialize' in path or 'deserialize' in path: tag='message-or-serialization-stack'
            elif any(re.search(r'([Gg]lyph|[Ss]hap(e|ing)|[Ll]ineBreak|SymbolLayout|addSymbols)',x) for x in path):tag='symbol-shaping-stack'
            elif any(re.search(r'(readSVarint|readVarint|readPacked|loadGeometry|readFields|readFeature|readTag|VectorTile)',x) for x in path):tag='MVT-read-or-geometry-stack'
            elif any(re.search(r'(populate|[Bb]ucket|addFeature|[Cc]lassif|evaluateFilter)',x) for x in path):tag='bucket-or-filter-stack'
            else:tag='other-active'
            for ss in (scope,'all-after-navigation'):
                scopes[ss][tag]+=1
            if scope=='before-useful' and tag not in ('(idle)','(program)'):
                examples[tag][f or '(anonymous)']+=1
        row['threads'][ident]={'type':worker,'thread':names.get(tid),'labels':{s:dict(v) for s,v in sorted(scopes.items())},'total_samples':total,'negative_time_deltas':negative,'missing_nodes':unknown,'before_useful_examples':{s:v.most_common(6) for s,v in examples.items()}}
    out.append(row)
print(json.dumps(out,indent=2,sort_keys=True))
