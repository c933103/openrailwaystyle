import collections, hashlib,json,pathlib,sys
root=pathlib.Path(sys.argv[1])
summary=[]
def merged_duration(intervals):
    result=[]
    for a,b in sorted(intervals):
        if not result or a>result[-1][1]:result.append([a,b])
        elif b>result[-1][1]:result[-1][1]=b
    return sum(b-a for a,b in result)/1000
for p in sorted(root.glob('[0-9][0-9]-screenshot-omit-*')):
    if not all((p/f).exists() for f in ('timeline-0-webgl.json','sample-chromium-0-webgl.json','webgl-0-cold.png')):continue
    fig=p/'webgl-0-cold.png'
    s=json.load(open(p/'sample-chromium-0-webgl.json'))
    m=s['observation']['admission']; first=s['milestones'][0]['first']; settled=s['milestones'][0]['settled']
    app=s['observation']; a=json.load(open(p/'timeline-0-webgl.json'))['traceEvents']
    anchor=next(x for x in a if x['name']=='atlas-profile:init-anchor')
    zero=anchor['ts']-1000*app['trace']['anchor']
    t=lambda x:round((x-zero)/1000,3)
    bycat=collections.Counter(x['name'] for x in a)
    prior=lambda label:next((round(x[0],3) for x in m if x[1]==label),None)
    end=prior('rail-protocol')
    threads={x['tid']:x['args'].get('name') for x in a if x.get('ph')=='M' and x['name']=='thread_name'}
    stops=[]
    for x in a:
        if x['name']!='LayerTreeHost::~LayerTreeHost' or x.get('dur',0)<=10_000:continue
        st,en=x['ts'],x['ts']+x['dur']; spawn=[e for e in a if e['pid']==x['pid'] and e['tid']==x['tid'] and e['name']=='ThreadControllerImpl::RunTask' and e.get('ts',en)<=st and e.get('ts',0)+e.get('dur',0)>=en]
        duties={}
        interesting={'VizCompositorThread','Compositor','CrGpuMain'}
        for thread in interesting:
            busy=[(max(st,e['ts']),min(en,e['ts']+e['dur'])) for e in a if threads.get(e['tid'])==thread and e.get('ph')=='X' and e.get('dur',0) and e['ts']<en and e['ts']+e['dur']>st]
            duties[thread]=round(merged_duration(busy),3)
        stops.append(dict(start_ms=t(st),end_ms=t(en),duration_ms=round(x['dur']/1000,3),on=threads.get(x['tid']), begin_before_witness=t(st)<first['now'], end_before_witness=t(en)<first['now'],begin_before_rail=t(st)<end,end_before_rail=t(en)<end,
                          task=spawn[0].get('args',{}) if spawn else None,thread_event_wall_ms=duties,
                          finish_gl_spans=[dict(start_ms=t(e['ts']),duration_ms=round(e['dur']/1000,3)) for e in a if e['name']=='ProxyImpl::FinishGLOnImplThread' and e.get('dur',0)>1000 and st<=e['ts']<en],
                          gpu_scheduler_spans=[dict(start_ms=t(e['ts']),duration_ms=round(e['dur']/1000,3)) for e in a if threads.get(e['tid'])=='CrGpuMain' and e.get('args',{}).get('src_func')=='RunNextTask' and e.get('dur',0)>1000 and st<=e['ts']<en]))
    hist={'arm':p.name,'rail_protocol_ms':end,'station_protocol_ms':prior('station-protocol'),'frame_capture_count':bycat['Screenshot'],'screenshot_copy_count':bycat['Surface::RequestCopyOfOutput'],'first_feature_poll_ms':round(first.get('now',0),3),'first_witness':first.get('web'),'settled_witness':settled.get('web'),
          'renderer_stops':stops,'transfers':len(s['ledger']),'bytes':sum(z[-1] for z in s['ledger']),'settled_sha256':hashlib.sha256(fig.read_bytes()).hexdigest(),'errors':s['errors']}
    summary.append(hist)
controls=[]
for p in sorted(root.glob('control-*')):
    a=json.loads((p/'trace.json').read_bytes())['traceEvents']
    s=json.loads((p/'sample.json').read_bytes())
    mark=next(e for e in a if e['name']==s['obs']['marks'][0][0])
    zero=mark['ts']-1000*s['obs']['marks'][0][1]
    controls.append(dict(arm=p.name,renderer=s['version']['product'],has_webgl=s['obs']['state']['hasWebGL'],
       stops=[dict(start_ms=round((e['ts']-zero)/1000,3),duration_ms=round(e.get('dur',0)/1000,3)) for e in a if e['name']=='LayerTreeHost::~LayerTreeHost']))
print(json.dumps(dict(full_app=summary,controls=controls),indent=2,sort_keys=True))
