from pathlib import Path
import hashlib,json,sys
out,root,controls=map(Path,sys.argv[1:4])
def put(f,obj):
 f.parent.mkdir(parents=True,exist_ok=True);f.write_text(json.dumps(obj,separators=(',',':'))+'\n')
def sha(p):
 d=hashlib.sha256()
 with p.open('rb') as f:
  for b in iter(lambda:f.read(262144),b''):d.update(b)
 return d.hexdigest()
h={}
for group in ['only-blank','only-tracks','only-stations','abbb']:
 for mode in ['canvas','webgl']:
  p=next((controls/group).glob('timeline-*-'+mode+'.json'))
  ts=json.loads(p.read_text())['traceEvents']
  t=max((e for e in ts if e['name']=='Screenshot'),key=lambda e:(e['args']['expected_display_time'],e['args']['frame_sequence']))
  put(out/'controls'/group/p.name,{'traceEvents':[t]})
  h['controls/'+group+'/'+p.name]=sha(p)
for group in ['verified','stages3']:
 for p in sorted((root/group).glob('timeline-*.json')):
  sample=p.with_name(p.name.replace('timeline-','sample-chromium-'))
  a=json.loads(sample.read_text())
  # Retain timings and URLs from a private test on fixture-only Atlas, not
  # browser state, headers, cookies, other tab traces or arbitrary resources.
  put(out/group/sample.name,{k:a[k] for k in ['mode','arm','delayGroup','browser','fixture','errors','ledger','milestones']}|{'stages':a['observation'].get('stages',[]),'anchor':a['observation']['trace']['anchor']})
  ts=json.loads(p.read_text())['traceEvents']; keep={'Screenshot','navigationStart','SchedulePostMessage','HandlePostMessage','RunMicrotasks'}
  ids={e['args'].get('data',{}).get('requestId') for e in ts if e['name']=='ResourceSendRequest' and e['args'].get('data',{}).get('url','').startswith('https://openrailwaymap.app/')}
  ts=[e for e in ts if
       (e['name'] in keep and (e['name']!='navigationStart' or '?mode=infrastructure&' in e['args'].get('data',{}).get('documentLoaderURL',''))) or
       (e['name'] in ('ResourceSendRequest','ResourceFinish') and e['args'].get('data',{}).get('requestId') in ids) or
       (e['name']=='FunctionCall' and e['args'].get('data',{}).get('url','').startswith('blob:http://127.0.0.1:')) or
       (e['name']=='atlas-profile:init-anchor' and e['ph']=='I')]
  put(out/group/p.name,{'traceEvents':ts});h[group+'/'+p.name]=sha(p);h[group+'/'+sample.name]=sha(sample)
put(out/'raw-input-hashes.json',h)
