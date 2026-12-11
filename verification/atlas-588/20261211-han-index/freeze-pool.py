import hashlib,json,shutil,sys
from pathlib import Path
out,root,controls=(Path(x) for x in sys.argv[1:])
hashes={}
def put(p,v):p.parent.mkdir(parents=True,exist_ok=True);p.write_text(json.dumps(v,separators=(',',':'))+'\n')
def read(p):return json.loads(p.read_text())
def digest(p):return hashlib.file_digest(p.open('rb'),'sha256').hexdigest()
for group in ['only-blank','only-tracks','only-stations','abbb']:
 for mode in ['canvas','webgl']:
  p=next((controls/group).glob('timeline-*-'+mode+'.json'))
  frame=max((e for e in read(p)['traceEvents'] if e['name']=='Screenshot'),key=lambda e:(e['args']['expected_display_time'],e['args']['frame_sequence']))
  dest=Path('controls')/group/p.name
  put(out/dest,{'traceEvents':[frame]});hashes[str(dest)]=digest(p)
for group in ['final','paired/ctl1','paired/lazy1','paired/lazy2','paired/ctl2']:
 for p in sorted((root/group).glob('timeline-*.json')):
  sample=p.with_name(p.name.replace('timeline-','sample-chromium-'));a=read(sample)
  put(out/group/sample.name,{k:a[k] for k in ['mode','arm','delayGroup','browser','fixture','errors','ledger','milestones']}|{'stages':a['observation']['stages'],'anchor':a['observation']['trace']['anchor']})
  ts=read(p)['traceEvents'];names={'Screenshot','navigationStart','SchedulePostMessage','HandlePostMessage','RunMicrotasks'}
  ids={e['args'].get('data',{}).get('requestId') for e in ts if e['name']=='ResourceSendRequest' and e['args'].get('data',{}).get('url','').startswith('https://openrailwaymap.app/')}
  ts=[e for e in ts if (e['name'] in names and (e['name']!='navigationStart' or '?mode=infrastructure&' in e['args'].get('data',{}).get('documentLoaderURL',''))) or (e['name'] in ('ResourceSendRequest','ResourceFinish') and e['args'].get('data',{}).get('requestId') in ids) or (e['name']=='FunctionCall' and e['args'].get('data',{}).get('url','').startswith('blob:http://127.0.0.1:')) or (e['name']=='atlas-profile:init-anchor' and e['ph']=='I')]
  put(out/group/p.name,{'traceEvents':ts});hashes[str(Path(group)/p.name)]=digest(p);hashes[str(Path(group)/sample.name)]=digest(sample)
  if group=='final':
   cpu=p.with_name(p.name.replace('timeline-','cpu-')); obj=read(cpu)
   # It is a profile of our one loopback fixture tab; strip ephemeral origins
   # and leave names, source line/column, parent links and browser timestamps.
   keys={'id','callFrame','children'}
   obj['nodes']=[{k:v for k,v in n.items() if k in keys} for n in obj['nodes']]
   put(out/group/cpu.name,{k:obj[k] for k in ['nodes','startTime','endTime','samples','timeDeltas']})
   hashes[str(Path(group)/cpu.name)]=digest(cpu)
put(out/'raw-input-sha256.json',hashes)
