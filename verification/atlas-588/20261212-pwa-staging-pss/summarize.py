import json
import statistics as st
import sys
from pathlib import Path
root=Path(sys.argv[1])
output={}
for name in ("atomic","firefox","race","memory-clean","quota","quota-stock"):
    cases=json.loads((root/f"{name}-results.json").read_text())
    rows=[]
    for c in cases:
        x={"arm":c["arm"],"inject":c["inject"],"corrupt":c["corrupt"],"verifiedHashes":c["verifiedCount"],"reused":c["syntheticCount"],"phases":[]}
        for p in c["steps"]:
            x["phases"].append({k:p[k] for k in ("label","ms","requests","bytes","gzipBytes","assetWrites","fromWorker")}|{"scratchCount":len(p["effective"]["scratch"]),"version":p["effective"]["token"],"newPins":p["effective"]["newPins"]})
        if "memory" in c:
            m=c["memory"]; assert len(m["before"])==4 and len(m["during"])>=4
            assert all(v["pssN"]==v["n"] and not v["missing"] for v in m["before"]+m["during"])
            base=st.median(v["pss"] for v in m["before"])
            peak=max(v["pss"] for v in m["during"])
            x["PssKiB"]={"baseline":base,"maxSample":peak,"increase":peak-base,"samples":len(m["during"]),"processCountRange":[min(v["n"] for v in m["during"]),max(v["n"] for v in m["during"])]}
        if "quota" in c: x["quota"]=c["quota"]
        if "precommit" in c:
            x["precommit"]=c["precommit"].copy(); x["precommit"]["scratch"]=[True for _ in x["precommit"]["scratch"]]; x["raced"]=[{k:v[k] for k in ("token","newPins","scratch","versions")} for v in c["raced"]];x["heldResponses"]=c["heldResponses"]
        rows.append(x)
    output[name]=rows
m={}
for arm in ("cap-4","wasm","stage"):
    cases=[c for c in output["memory-clean"] if c["arm"]==arm]
    assert len(cases)==4
    def stats(x): return [round(min(x),2),round(st.median(x),2),round(max(x),2)]
    m[arm]={"DclMsMinMedianMax":stats([c["phases"][0]["ms"] for c in cases]),"PeakPssIncreaseMiBMinMedianMax":stats([c["PssKiB"]["increase"]/1024 for c in cases]),"PeakAbsolutePssMiBMinMedianMax":stats([c["PssKiB"]["maxSample"]/1024 for c in cases])}
output["memorySummary"]=m
print(json.dumps(output,indent=2)+"\n",end="")
