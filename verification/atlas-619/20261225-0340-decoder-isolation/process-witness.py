"""Disposable Linux runner, observe only the launched diagnostic process tree."""
import collections,hashlib,json,os,re,signal,subprocess,sys,time
from pathlib import Path
HZ=os.sysconf('SC_CLK_TCK')
MAPPING_THRESHOLDS=(600*1024,1500*1024,3000*1024,6000*1024,9000*1024)
mapping_seen={}
MAPPING_PERIOD_S=15
MAPPING_LIMIT=48
HEADER=re.compile(r'^([0-9a-f]+)-([0-9a-f]+) ([rwxps-]{4}) [0-9a-f]+ [0-9a-f]+:[0-9a-f]+ +[0-9]+(?: +(.*))?$')
FIELDS=('Size','Rss','Pss','Anonymous','Private_Dirty','Private_Clean','Shared_Dirty','Shared_Clean','AnonHugePages','Swap')
def classify(path):
    if not path:return 'unnamed-anonymous'
    if path.startswith('[anon:') or path.startswith('[anon_shmem:'):
        low=path.lower()
        for token in ('gigacage','bmalloc','javascriptcore','jsc','webassembly','webkit','malloc','heap','stack','jit'):
            if token in low:return 'labeled-anon:'+token
        return 'other-labeled-anonymous'
    if path in ('[heap]','[stack]','[vdso]','[vvar]','[vsyscall]'):return path
    low=path.lower()
    if 'memfd:' in low:return 'memfd'
    if path.startswith('/dev/dri/'):return 'graphics-device'
    if path.startswith('/dev/shm/'):return 'shared-memory'
    if '.so' in low:return 'shared-library'
    if path.startswith('['):return 'other-kernel'
    return 'other-file'
# The old broad "malloc" group intentionally conflates several labels.
# Only established, exact allocator labels are disclosed; unknown names,
# raw paths and addresses are never included in the serialized evidence.
def allocator_tag(path,coarse):
    if coarse!='labeled-anon:malloc':return None
    if not path or not path.startswith('[anon:') or not path.endswith(']'):
        return 'unknown-malloc-label'
    v=path[6:-1].strip().casefold()
    return {'glibc: malloc':'glibc-mmap-or-fallback',
            'glibc: malloc arena':'glibc-thread-arena',
            'glibc: loader malloc':'glibc-loader',
            'malloc':'generic-malloc', 'wkfastmalloc':'webkit-fastmalloc'}.get(v,'unknown-malloc-label')

def mapping_reason(state,rss,now):
    if state['count']>=MAPPING_LIMIT:return None
    crossed=[level for level in MAPPING_THRESHOLDS if rss>=level and level not in state['crossed']]
    previous=state.get('last_rss')
    periodic=(rss>=MAPPING_THRESHOLDS[0] or (previous is not None and previous>=MAPPING_THRESHOLDS[0])) and now-state.get('last',now)>=MAPPING_PERIOD_S
    decrease=previous is not None and previous>=MAPPING_THRESHOLDS[0] and rss<=previous*0.5
    if not (crossed or periodic or decrease):return None
    state['crossed'].update(crossed);state['last']=now;state['last_rss']=rss;state['count']+=1
    return {'crossedKiB':crossed,'periodic':periodic,'largeDecrease':decrease,'sampleOrdinal':state['count']}

def summarize_smaps(raw):
    aggregate=collections.defaultdict(lambda:collections.Counter());alloc=collections.defaultdict(lambda:collections.Counter());maps=[];cur=None
    def finish():
        if not cur:return
        key=(cur['kind'],cur['perms'])
        a=aggregate[key];a['maps']+=1
        for k,v in cur['metrics'].items():a[k]+=v
        tag=cur.get('allocatorTag')
        if tag:
            b=alloc[(tag,cur['perms'])];b['maps']+=1
            for k,v in cur['metrics'].items():b[k]+=v
        maps.append(cur)
    for line in raw.splitlines():
        m=HEADER.match(line)
        if m:
            finish()
            # Never store raw address ranges or filenames; within-process
            # opaque region ID lets subsequent samples detect retention.
            begin,end,perms,path=m.groups();kind=classify(path)
            rid=hashlib.sha256((begin+'/'+end+'/'+kind).encode()).hexdigest()[:16]
            cur={'region':rid,'kind':kind,'perms':perms,'metrics':{}}
            tag=allocator_tag(path,kind)
            if tag:cur['allocatorTag']=tag
            continue
        if cur:
            k,sep,v=line.partition(':')
            parts=v.strip().split()
            if k in FIELDS and len(parts)==2 and parts[0].isdigit() and parts[1]=='kB':cur['metrics'][k]=int(parts[0])
    finish()
    if not maps or not any('Rss' in x['metrics'] for x in maps):raise ValueError('missing smaps metrics')
    return {'mappingCount':len(maps),'groups':[{'kind':k,'perms':p,**dict(v)} for (k,p),v in sorted(aggregate.items())],
             'allocatorGroups':[{'tag':tag,'perms':perms,**dict(v)} for (tag,perms),v in sorted(alloc.items())],
             'largestByRss':sorted(maps,key=lambda x:x['metrics'].get('Rss',0),reverse=True)[:16]}
def mapping_sample(p,pid,start,rss):
    key=(pid,start);state=mapping_seen.setdefault(key,{'crossed':set(),'count':0})
    reason=mapping_reason(state,rss,time.monotonic())
    if reason is None:return None
    # procfs metadata only. Same launched browser descendant; no
    # memory contents, no ptrace, no credentials, no elevated access.
    def alarm(_sig,_frame):raise TimeoutError('bounded smaps metadata snapshot')
    prior=signal.signal(signal.SIGALRM,alarm);signal.alarm(3)
    try:
        with (p/'smaps').open('r',errors='replace') as f:raw=f.read(16*1024*1024+1)
        if len(raw)>16*1024*1024:raise ValueError('smaps size limit')
        after=stat(p/'stat')
        if not after or after['id']!=pid or after['start_ticks']!=start:raise ValueError('process identity changed during smaps')
        return {**reason,'observedRssKiB':rss,'mappingSummary':summarize_smaps(raw)}
    except (OSError,TimeoutError,ValueError) as e:
        return {**reason,'observedRssKiB':rss,'unavailable':type(e).__name__}
    finally:
        signal.alarm(0);signal.signal(signal.SIGALRM,prior)
def selftest_smaps():
    raw='1000-2000 rw-p 00000000 00:00 0 [anon:JSC-heap]\nSize: 4 kB\nRss: 3 kB\nAnonymous: 3 kB\n2000-3000 rw-p 00000000 00:00 0\nSize: 4 kB\nRss: 2 kB\nAnonymous: 2 kB\n3000-4000 r--p 00000000 00:00 0 /private/sensitive-path.so\nSize: 4 kB\nRss: 1 kB\n'
    q=summarize_smaps(raw);assert q['mappingCount']==3 and sum(g.get('Rss',0) for g in q['groups'])==6
    assert q['largestByRss'][0]['kind']=='labeled-anon:jsc' and 'sensitive-path' not in json.dumps(q)
    assert len({x['region'] for x in q['largestByRss']})==3
    assert classify('/dev/dri/renderD128')=='graphics-device' and classify('/dev/shm/example')=='shared-memory'
    labels=[' glibc: malloc',' glibc: malloc arena',' glibc: loader malloc','malloc','secret-unknown-malloc-label']
    fixture=''.join(f'{(i+1)*4096:x}-{(i+2)*4096:x} rw-p 00000000 00:00 0 [anon:{label}]\nSize: 4 kB\nRss: {i+1} kB\nPrivate_Dirty: {i+1} kB\n' for i,label in enumerate(labels))
    q=summarize_smaps(fixture)
    assert q['mappingCount']==5 and len(q['allocatorGroups'])==5
    totals={x['tag']:x['Rss'] for x in q['allocatorGroups']}
    assert totals=={'glibc-mmap-or-fallback':1,'glibc-thread-arena':2,'glibc-loader':3,'generic-malloc':4,'unknown-malloc-label':5}
    coarse=next(x for x in q['groups'] if x['kind']=='labeled-anon:malloc')
    assert coarse['Rss']==sum(totals.values())==15
    assert 'secret-unknown' not in json.dumps(q) and '1000-2000' not in json.dumps(q)
    state={'crossed':set(),'count':0}
    assert mapping_reason(state,300*1024,0) is None
    assert mapping_reason(state,700*1024,1)['crossedKiB']==[600*1024]
    assert mapping_reason(state,701*1024,2) is None
    assert mapping_reason(state,710*1024,16)['periodic']
    assert mapping_reason(state,300*1024,17)['largeDecrease']
    assert mapping_reason(state,1700*1024,18)['crossedKiB']==[1500*1024]
    state['count']=MAPPING_LIMIT;assert mapping_reason(state,10000*1024,100) is None
    # Playwright v1.64.1 WebKit r2370 is based on upstream 56453fdfe0b0ca6258c23e6453b34f70b885d13f.
    # pas_page_malloc.c sets PR_SET_VMA_ANON_NAME to WKFastMalloc on Linux.
    wk='1000-2000 rw-p 00000000 00:00 0 [anon:WKFastMalloc]\nRss: 3 kB\n2000-3000 rw-p 00000000 00:00 0 [anon:private-WKFastMalloc-suffix]\nRss: 7 kB\n'
    q=summarize_smaps(wk)
    assert {g['tag']:g['Rss'] for g in q['allocatorGroups']}=={'webkit-fastmalloc':3,'unknown-malloc-label':7}
    assert 'private-WKFastMalloc' not in json.dumps(q)
    print('bounded mapping attribution, exact-label reconciliation, periodic/shrink sampling and confidentiality controls passed')
def read(path):
    try:return path.read_text()
    except (FileNotFoundError,ProcessLookupError,PermissionError,OSError):return None
def stat(path):
    s=read(path)
    if not s:return None
    try:
        left=s.index('(');right=s.rindex(')');r=s[right+2:].split()
        return {'id':int(s[:left].strip()),'comm':s[left+1:right], 'state':r[0],
                'parent':int(r[1]),'user':int(r[11]),'system':int(r[12]),'start_ticks':int(r[19]),
                'rss_pages':int(r[21])}
    except (ValueError,IndexError):return None
def sample(root_pid,previous):
    queue=[root_pid];seen=set();rows=[];current={}
    # Some procfs configurations omit task/children. Enumerate only PID and
    # PPID to recover the ancestry, then sample only our child's descendants.
    children=collections.defaultdict(list)
    proc=subprocess.run(['ps','-e','-o','pid=,ppid='],capture_output=True,text=True,timeout=3,check=True)
    for line in proc.stdout.splitlines():
        child,parent=map(int,line.split());children[parent].append(child)
    while queue and len(seen)<256:
        pid=queue.pop(0)
        if pid in seen:continue
        seen.add(pid);queue.extend(children.get(pid,()))
        p=Path('/proc')/str(pid);head=stat(p/'stat')
        if not head:continue
        threads=[];waits=collections.Counter()
        try:tasks=list((p/'task').iterdir())
        except OSError:continue
        for task in tasks[:512]:
            info=stat(task/'stat')
            if not info:continue
            child=read(task/'children')
            if child:queue.extend(int(x) for x in child.split() if x.isdigit())
            wait=(read(task/'wchan') or '').strip()[:80]
            waits[(info['comm'],info['state'],wait)]+=1
            key=(pid,head['start_ticks'],info['id'],info['start_ticks'])
            cpu=info['user']+info['system'];current[key]=cpu
            old=previous.get(key)
            if old is not None and cpu>=old:info['delta_cpu_ticks']=cpu-old
            else:info['delta_cpu_ticks']=None
            info['wchan']=wait
            sched=(read(task/'schedstat') or '').strip().split()
            if len(sched)==3 and all(t.isdigit() for t in sched):info['schedstat_ns']=[int(t) for t in sched]
            threads.append(info)
        # Keep the process main thread plus busiest thread samples. Aggregate
        # *all* captured wait states so quiet/deadlocked threads aren't hidden.
        top=sorted(threads,key=lambda x:x['delta_cpu_ticks'] if x['delta_cpu_ticks'] is not None else -1,reverse=True)[:12]
        if not any(t['id']==pid for t in top):
            top.extend(t for t in threads if t['id']==pid)
        head.update(threads_seen=len(threads),threads_listed=len(tasks),top_threads=top,
                    wait_counts=[{'comm':c,'state':s,'wchan':w,'count':n} for (c,s,w),n in sorted(waits.items())])
        status={}
        for line in (read(p/'status') or '').splitlines():
            field,_,value=line.partition(':')
            if field in ('VmSize','VmRSS','RssAnon','RssFile','RssShmem','VmSwap','VmData'):
                parts=value.split()
                if len(parts)==2 and parts[0].isdigit() and parts[1]=='kB':status[field]=int(parts[0])
        head['memory_kib']=status
        if 'WPEWebProcess' in head['comm']:
            mapping=mapping_sample(p,pid,head['start_ticks'],status.get('VmRSS',0))
            if mapping:head['rss_mapping_attribution']=mapping
        rows.append(head)
    mem={}
    for line in (read(Path('/proc/meminfo')) or '').splitlines():
        if line.split(':')[0] in ('MemAvailable','SwapFree'):
            mem[line.split(':')[0]]=line.split(':',1)[1].strip()
    pressure={k:read(Path('/proc/pressure')/k) for k in ('cpu','memory','io')}
    return {'epoch_ns':time.time_ns(),'monotonic_ns':time.monotonic_ns(),'clk_tck':HZ,'pagesize':os.sysconf('SC_PAGE_SIZE'),
            'scope':'descendants of diagnostic child only','root_pid':root_pid,
            'processes':rows,'process_tree_truncated':bool(queue),'meminfo':mem,'pressure':pressure},current
def run(args):
    out,log,*cmd=args
    if not cmd:raise ValueError('no command')
    with open(out,'w',buffering=1) as f,open(log,'w') as l:
        child=subprocess.Popen(cmd,stdout=l,stderr=subprocess.STDOUT,start_new_session=True)
        previous={};start=time.monotonic()
        try:
            while child.poll() is None:
                t=time.monotonic()
                try:
                    row,previous=sample(child.pid,previous)
                    row['elapsed_sec']=t-start
                except Exception as error:
                    row={'monitor_error':type(error).__name__,'epoch_ns':time.time_ns(),'elapsed_sec':t-start}
                f.write(json.dumps(row,separators=(',',':'))+'\n')
                time.sleep(max(0,1-(time.monotonic()-t)))
        finally:
            if child.poll() is None:
                os.killpg(child.pid,signal.SIGTERM)
                try:child.wait(timeout=5)
                except subprocess.TimeoutExpired:os.killpg(child.pid,signal.SIGKILL);child.wait()
            f.write(json.dumps({'exit':child.returncode,'epoch_ns':time.time_ns(),'elapsed_sec':time.monotonic()-start},separators=(',',':'))+'\n')
        return child.returncode
if __name__=='__main__':
    if sys.argv[1:]==['--self-test']:selftest_smaps()
    else:sys.exit(run(sys.argv[1:]))
