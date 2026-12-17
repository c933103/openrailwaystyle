import json,pathlib,statistics
def md(xs): return round(statistics.median(xs),2)
paths=[p for p in map(pathlib.Path,("forward.split.json","reverse.split.json","control.split.json")) if p.exists() and p.stat().st_size]
ref={}
for p in paths:
 q=json.loads(p.read_text())
 for c in q["cases"]:
  assert not c["external"]
  s=c["stages"]
  k=c["width"]
  m={name: [a["samples"], [v["counts"] for v in a["timings"]]] for name,a in s["motion"].items()}
  sig=([[v[k] for k in ("pixels","reqs","counts","rails","marks","labelLayers","unsupported")] for v in s["results"]],m)
  assert k not in ref or ref[k]==sig
  ref[k]=sig
  for name,a in s["motion"].items():
   ts=a["timings"]; assert len(ts)==40
   def sums(fun): return md([fun(t) for t in ts])
   print(p.stem,k,c["arm"],name,{**{key:sums(lambda t:t["rail"][key]) for key in ts[0]["rail"]},"line":sums(lambda t:t["stage"]["line"]),"total":sums(lambda t:t["cpuMs"]),"portableMeasured":sums(lambda t:t["rail"]["project"]+t["rail"]["offset"]),"apiMeasured":sums(lambda t:sum(t["rail"][k] for k in ("setup","path","stroke"))),"unassignedLine":sums(lambda t:t["stage"]["line"]-sum(t["rail"][k] for k in ("project","offset","setup","path","stroke")))})
