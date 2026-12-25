import zipfile,json,collections,hashlib,gzip,math
z=zipfile.ZipFile('17821614851.zip')
tiles={t['key']:t for t in json.loads(z.read('tiles.json'))}
for k,t in tiles.items():
 b=z.read(k+'.pbf.gz'); d=gzip.decompress(b)
 assert len(b)==t['bytes'] and hashlib.sha256(b).hexdigest()==t['sha256']
 assert len(d)==t['decodedBytes'] and hashlib.sha256(d).hexdigest()==t['decodedSha256']
out={'tiles':len(tiles),'compressed_bytes':sum(t['bytes'] for t in tiles.values()),'arms':[]}
for p in ['17823047102.zip','17822772182.zip','17822801916.zip']:
 a=zipfile.ZipFile(p); d=json.loads(a.read('recorded-decode/result.json'))
 w=json.loads(z.read('workload-'+d['workload']+'.json'))
 starts={e['seq']:e for e in d['events'] if e['kind']=='job-start'}
 ends={e['seq']:e for e in d['events'] if e['kind']=='job-end'}
 assert len(w)==len(starts)==len(ends)==len(d['cases'])
 assert all(c['ok'] for c in d['cases'])
 assert [e['key'] for e in sorted(starts.values(),key=lambda x:x['seq'])]==[e['key'] for e in w]
 for i,e in starts.items():
  assert ends[i]['key']==e['key'] and ends[i]['decodedBytes']==tiles[e['key']]['decodedBytes'] and e['bytes']==tiles[e['key']]['bytes']
 times=sorted(e['ms'] for e in ends.values()); drifts=sorted(e['drift'] for e in starts.values())
 q=lambda x,p:x[math.ceil(len(x)*p)-1]
 active=peak=0
 for e in d['events']:
  if e['kind']=='job-start':active+=1;peak=max(peak,active)
  elif e['kind']=='job-end':active-=1
 assert not active
 ps=[json.loads(x) for x in a.read('recorded-decode/process.ndjson').splitlines()]
 rss=[sum(p['memory_kib']['VmRSS'] for p in s.get('processes',[]) if p['comm']=='WPEWebProcess') for s in ps]
 anon=[sum(p['memory_kib'].get('RssAnon',0) for p in s.get('processes',[]) if p['comm']=='WPEWebProcess') for s in ps]
 fail=[e for e in ends.values() if e['key']=='6/32/22']
 terminal=collections.Counter(e['originalTerminal'] for e in w)
 original=[e['observedDecodeMs'] for e in w if e['key']=='6/32/22']
 out['arms'].append(dict(artifact=p,workload=d['workload'],arm=d['arm'],jobs=len(w),original_terminal=terminal,p50_ms=q(times,.5),p95_ms=q(times,.95),max_ms=max(times),peak_overlap=peak,drift_p95_ms=q(drifts,.95),drift_max_ms=max(drifts),wpe_peak_rss_kib=max(rss),wpe_peak_anon_kib=max(anon),suspect_tile_ms=[e['ms'] for e in fail],suspect_original_ms=original,observed_span_ms=max(e['at'] for e in ends.values())-min(e['at'] for e in starts.values()),recorded_span_ms=w[-1]['offsetMs']))
print(json.dumps(out,indent=2)); open('summary.json','w').write(json.dumps(out,indent=2)+'\n')
