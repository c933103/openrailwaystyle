import json,sys,statistics as st
ref={}
for p in sys.argv[1:]:
 q=json.load(open(p))
 for c in q["cases"]:
  assert not c["external"]
  k=c["width"]
  s=c["stages"]
  sig=([[v[x] for x in ("pixels","reqs","counts","rails","marks","labelLayers","unsupported")] for v in s["results"]],{n:[a["samples"],[v["counts"] for v in a["timings"]]] for n,a in s["motion"].items()})
  assert ref.setdefault(k,sig)==sig, (p,c["arm"],k)
  for n,a in s["motion"].items():
   rows=a["timings"]
   assert len(rows)==40
   def m(xs):return round(st.median(xs),2)
   out={f:m(v["coarse"][f] for v in rows) for f in rows[0]["coarse"]}
   out.update(line=m(v["stage"]["line"] for v in rows),callback=m(v["cpuMs"] for v in rows),
    tail=m(v["stage"]["line"]-sum(v["coarse"][k] for k in ("lookup","sort","membership","style","submit")) for v in rows),
    prep=m(sum(v["coarse"][k] for k in ("lookup","sort","membership","style")) for v in rows))
   print(p,k,c["arm"],n,out)
