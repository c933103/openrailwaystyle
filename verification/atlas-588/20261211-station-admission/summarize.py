import glob, json, re, sys
from pathlib import Path
from urllib.parse import urlsplit
root=Path(sys.argv[1])
def group(u):
    m=re.search(r'https://openrailwaymap\.app(/[^?#]*)',u)
    if not m: return
    p=m.group(1).split('/')
    return next((part.split(',')[0] for part in p if part.startswith(('railway_line_high','standard_railway_text_stations','points_of_interest'))),None)
def physical(u):
    q=urlsplit(u)
    return q.path.count('/')==4
rows=[]
for f in sorted(root.glob('fresh-*/sample-*.json'),key=lambda p:int(p.parent.name.split('-')[-1])):
    raw=json.loads(f.read_text()); ev=raw['observation']['admission']; row={}
    for p in ('style-inputs-ready','webgl-constructor','canvas-mount'):
        row[p]=next((round(t,2) for t,phase,u,meta in ev if phase==p),None)
    for g in ('railway_line_high','standard_railway_text_stations','points_of_interest'):
        sub=[(t,p,u,m) for t,p,u,m in ev if group(u)==g]
        rq=next(((t,u,m) for t,p,u,m in sub if p=='pool-request' and physical(u)),None)
        tx=next(((t,u,m) for t,p,u,m in sub if p=='pool-send' and physical(u)),None)
        out={}
        for key in ('rail-protocol','station-protocol','station-adapter','pool-request','pool-send','pool-bytes'):
            first=next(((t,u,m) for t,p,u,m in sub if p==key and (key.endswith('protocol') is False or m!='json') and (not key.startswith('pool') or physical(u))),None)
            if first: out[key]=[round(first[0],2),first[1],first[2]]
        if rq and tx:
            rt,ru,rm=rq
            same=next((t for t,p,u,m in sub if p=='pool-send' and u==ru and t>=rt),None)
            if same is not None: out['first_request_wait_ms']=round(same-rt,2)
            firstsend=tx[0]
            out['previous_first_party_pool_sends']=sum(t<firstsend and p=='pool-send' and 'openrailwaymap.app' not in u for t,p,u,m in ev)
            out['previous_rail_pool_sends']=sum(t<firstsend and p=='pool-send' and group(u)=='railway_line_high' for t,p,u,m in ev)
            sent_before=[(t,u) for t,p,u,m in ev if p=='pool-send' and t<firstsend and 'openrailwaymap.app' in u]
            out['active_at_first_request']=rm['originActive']
            out['before_first_send_provider_datasets']=sorted({urlsplit(u).path.split('/')[1] for t,u in sent_before})
        row[g]=out
    witness=raw['milestones'][0]
    row.update(id=f.parent.name,mode=raw['mode'],arm=raw['arm'],request_count=len(raw['ledger']),browser=raw['browser'],errors=raw['errors'],settled=witness['settled']['web'] or witness['settled']['flat'])
    rows.append(row)
print(json.dumps(rows,indent=2,sort_keys=True))
