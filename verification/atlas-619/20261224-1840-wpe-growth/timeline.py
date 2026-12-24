import json,zipfile,datetime
from pathlib import Path
z=zipfile.ZipFile('17789309788.zip');p='browser-review/diagnostic-paired/'
rows=[json.loads(l) for l in z.read(p+'predecessors-process.ndjson').splitlines()]
e=[]
for line in z.read(p+'predecessors.log').decode().splitlines():
 if line.startswith(('MAINLINE_CASE_START ','MAINLINE_CASE_END ','MAINLINE_CAMERA_EVAL_BEGIN ','MAINLINE_CAMERA_EVAL_END ')):
  kind,j=line.split(' ',1);x=json.loads(j);x['kind']=kind;x['at_ms']=datetime.datetime.fromisoformat(x['at'].replace('Z','+00:00')).timestamp()*1e3;e.append(x)
out=[]
for r in rows:
 for v in r.get('processes',[]):
  if 'WPEWebProcess' not in v.get('comm',''):continue
  ms=r['epoch_ns']/1e6;prior=[x for x in e if x['at_ms']<=ms]
  if not prior or prior[-1]['profile']!='safari':continue
  out.append({'atMs':ms,'pid':v['id'],'memKiB':v.get('memory_kib',{}),'case':{k:prior[-1][k] for k in ('name','projection','zoom','kind')},'topThreads':[{k:t.get(k) for k in ('comm','state','delta_cpu_ticks','wchan')} for t in v.get('top_threads',[])[:4]]})
assert len(out)==81 and len({x['pid'] for x in out})==1
Path('wpe-memory-timeline.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n')
