import json,bisect,collections,pathlib,sys,hashlib
if len(sys.argv)!=4: raise SystemExit("usage: align-map.py FAILED_DIAGNOSTIC_DIR HEALTHY_DIAGNOSTIC_DIR OUTPUT_JSON")
paths={"failure":pathlib.Path(sys.argv[1]),"healthy":pathlib.Path(sys.argv[2])}
expected={"failure":("3b76617a36991170a6d38bd75eb9cf1f74a709613ba887262fa7049ea4cbe959","179129a62d856d1854d70626a553e423831f92621fc06b263d2545ce9bdcdf6c"),
"healthy":("5b99fae42a46d128227f2b96076e0ce5c9ccba5ad10b5e5150a9c7f414463291","b38952a3cfdafbe0299da26ea8ba75a551e9fd973d466439c367cf819cc3e336")}
out={}
for name,path in paths.items():
 for f,digest in zip(["trace-process.ndjson","traced-prefix/case-witness.ndjson"],expected[name]):
  assert hashlib.sha256((path/f).read_bytes()).hexdigest()==digest
 rows=[json.loads(l) for l in (path/'traced-prefix/case-witness.ndjson').open()]
 native=[]
 for l in (path/'trace-process.ndjson').open():
  p=json.loads(l)
  ws=[x for x in p.get('processes',[]) if x['comm']=='WPEWebProcess' and x['state']!='Z' and 'memory_kib' in x]
  if len(ws)==1:
   x=ws[0];native.append((p['epoch_ns']/1e6,x['memory_kib']['VmRSS'],x['memory_kib'].get('RssAnon',0)))
 ts=[x[0] for x in native]
 result=[]
 for i,r in enumerate(rows):
  t=r['timing'];s=r['sample'];a=bisect.bisect_right(ts,t['started']);b=bisect.bisect_right(ts,t['traceEnd'])
  prior=native[a-1] if a else None
  inside=native[a:b]
  latest=native[b-1] if b else None
  exact=set(s['ids'])==set(r['expected']) and len(s['ids'])==len(r['expected'])
  result.append({'i':i,'case':[s['projection'],s['name'],s['zoom']],'exact':exact,'latency_ms':s['latencyMs'],'start_ms':t['started'],'end_ms':t['traceEnd'],'prior_rss_kib':prior[1] if prior and t['started']-prior[0]<1500 else None,'end_rss_kib':latest[1] if latest and t['traceEnd']-latest[0]<1500 else None,'samples_in_case':len(inside),'peak_rss_kib':max((x[1] for x in inside),default=None),'reader':r['reader'],'failures':r['failures']})
 out[name]=result
 print(name,'case count',len(result),'native count',len(native))
 for r in result:
  if r['failures'] and (not result[r['i']-1]['failures'] or not r['exact']) or (r['peak_rss_kib'] or 0)>1000000 and (r['i']%8==0 or r['i']==len(result)-1) or r['i']%40==0:
   print(r['i'],r['case'],r['exact'],r['latency_ms'],r['prior_rss_kib'],r['end_rss_kib'],r['reader'],r['failures'])
a=out["failure"];b=out["healthy"]
assert len(a)==210 and len(b)==228 and [r["case"] for r in a]==[r["case"] for r in b[:len(a)]]
assert a[75]["failures"]==["decode-timeout"] and not a[75]["exact"]
assert all(r["reader"]["decodedTileBytes"]==b[i]["reader"]["decodedTileBytes"] for i,r in enumerate(a) if i>=76)
comparison={}
for k,rs in out.items():
 vals=[]
 for i in range(76,min(len(rs),210)):
  r,p=rs[i],rs[i-1]
  if r["reader"]==p["reader"] and r["end_rss_kib"] is not None and p["end_rss_kib"] is not None and r["samples_in_case"]>0:
   vals.append({"i":i,"case":r["case"],"rss_delta_kib":r["end_rss_kib"]-p["end_rss_kib"]})
 comparison[k]={"intervals":vals,"positive":sum(x["rss_delta_kib"]>0 for x in vals),"net_kib":sum(x["rss_delta_kib"] for x in vals)}
out={"source_hashes":expected,"comparison":comparison,"cases":out}
json.dump(out,open(sys.argv[3],"w"),indent=2)
print("unchanged-reader intervals",[(k,len(v["intervals"]),v["positive"],v["net_kib"]) for k,v in comparison.items()])
