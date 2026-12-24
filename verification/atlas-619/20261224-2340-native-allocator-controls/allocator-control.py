import subprocess,json,monitor,re,os
def run():
    data=subprocess.check_output(['./allocator-control'],text=True,env={**os.environ,'MALLOC_ARENA_MAX':'4'})
    out={}
    for m in re.finditer(r'^PHASE ([\w-]+) (\d+) (\d+) (\d+) (\d+) (\d+)\n(.*?)^ENDPHASE$',data,flags=re.M|re.S):
        phase,*vals,raw=m.groups()
        q=monitor.summarize_smaps(raw)
        out[phase]={'mallinfo2':dict(zip(('hblks','hblkhd','arena','uordblks','fordblks'),map(int,vals))),'allocatorGroups':q['allocatorGroups'],'unnamed':[g for g in q['groups'] if g['kind'] in ['unnamed-anonymous','[heap]']]}
    assert len(out)==6
    b,l,f,a,af,e=[out[x]['mallinfo2'] for x in ['baseline','large-live','large-free','arena-live','arena-free','arena-exit']]
    assert l['hblkhd']-b['hblkhd']>=32*1024**2 and f['hblkhd']==b['hblkhd']
    assert a['arena']-f['arena']>=8*1024**2 and a['uordblks']-f['uordblks']>=8*1024**2 and af['uordblks']<a['uordblks']-8*1024**2
    return out
results=[run() for _ in range(3)]
summary={'kernel':os.uname().release,'libc':os.confstr('CS_GNU_LIBC_VERSION'),'runs':results}
open('allocator-control-summary.json','w').write(json.dumps(summary,indent=2)+'\n')
for i,run in enumerate(results):
 print('run',i+1)
 for phase,d in run.items():
  print(phase,d['mallinfo2'],[g['tag'] for g in d['allocatorGroups']],[g['Rss'] for g in d['unnamed'] if g['kind']=='unnamed-anonymous' and g['perms']=='rw-p'])
