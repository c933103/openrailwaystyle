import json,datetime,collections
from pathlib import Path
b=Path('17816304487/browser-review/diagnostic-paired')
start=None;end=None;idle_begin=None;idle_end=None;events=[]
for l in (b/'fresh-b.log').open():
 if not l.startswith(('MAINLINE_CASE_START ','MAINLINE_CASE_END ','DIAGNOSTIC_IDLE_PLATEAU_BEGIN ','DIAGNOSTIC_IDLE_PLATEAU_END ')):continue
 kind,raw=l.split(' ',1);d=json.loads(raw);t=datetime.datetime.fromisoformat(d['at']).timestamp();events.append((t,kind,d))
 if d.get('name')=='Poland–Warsaw' and d.get('projection')=='mercator' and d.get('zoom')==4:
  if kind=='MAINLINE_CASE_START':start=t
  elif kind=='MAINLINE_CASE_END':end=t
 if kind=='DIAGNOSTIC_IDLE_PLATEAU_BEGIN':idle_begin=t
 if kind=='DIAGNOSTIC_IDLE_PLATEAU_END':idle_end=t
assert start and end and idle_begin and idle_end
rows=[];death=[]
for l in (b/'fresh-b-process.ndjson').open():
 r=json.loads(l);t=r['epoch_ns']/1e9
 for p in r.get('processes',[]):
  if p['comm']!='WPEWebProcess':continue
  if p.get('state')=='Z': death.append({'pid':p['id'],'epoch':t,'secondsIntoIdle':t-idle_begin,'state':'Z'})
  if 'VmRSS' not in p.get('memory_kib',{}):continue
  g=p.get('rss_mapping_attribution',{}).get('mappingSummary',{})
  tags=collections.Counter()
  for x in g.get('allocatorGroups',[]):tags[x['tag']]+=x['Rss']
  assert not g or sum(tags.values())==sum(x['Rss'] for x in g['groups'] if x['kind']=='labeled-anon:malloc')
  latest=next((q for q in reversed(events) if q[0]<=t),None)
  rows.append(dict(pid=p['id'],epoch=t,warMs=round((t-start)*1000),rssKiB=p['memory_kib']['VmRSS'],anonKiB=p['memory_kib'].get('RssAnon'),cpuTicks=p['user']+p['system'],allocatorKiB=tags,case=[latest[1],latest[2].get('name'),latest[2].get('projection'),latest[2].get('zoom')] if latest else None))
assert len({x['pid'] for x in rows})==1
before=min(rows,key=lambda x:abs(x['epoch']-start));after=min(rows,key=lambda x:abs(x['epoch']-end));last=rows[-1]
idle=[x for x in rows if idle_begin<=x['epoch']<=idle_end]
assert idle and idle_end-idle_begin>=29.9 and death and death[0]['pid']==before['pid'] and 0<death[0]['secondsIntoIdle']<idle_end-idle_begin
peak=max(rows,key=lambda x:x['rssKiB'])
largest=max(rows,key=lambda x:x['allocatorKiB'].get('webkit-fastmalloc',0))
report={'caseSeconds':end-start,'samePID':before['pid'],'zombieSamples':death,'before':before,'after':after,'peak':peak,'last':last,'largestMapping':largest,'idle':{'durationSeconds':idle_end-idle_begin,'minRssKiB':min(x['rssKiB'] for x in idle),'maxRssKiB':max(x['rssKiB'] for x in idle),'samples':len(idle)},'timeline':[x for x in rows if x['epoch']>=start]}
Path('warsaw-native.json').write_text(json.dumps(report,indent=2)+'\n')
print({k:v for k,v in report.items() if k!='timeline'})
