"""Independent coverage qualification for the retained worldwide fixture.
The primary browser acceptance still runs byte-exact and keeps its exit code.
"""
import argparse,json,math
from pathlib import Path
parser=argparse.ArgumentParser()
parser.add_argument("manifest",type=Path);parser.add_argument("report",type=Path)
parser.add_argument("receipt",type=Path);parser.add_argument("--safari-prefix",type=int)
a=parser.parse_args()
m=json.loads(a.manifest.read_text())
r=json.loads(a.report.read_text())
assert m["generation"]==r["generation"]=="b0bbe9ea2e5243c366465d72"
assert m["complete"] is True and len(m["controls"])==20
controls={c["name"]:c for c in m["controls"]}
assert len(controls)==20
profiles=["desktop","android","safari"] if a.safari_prefix is None else ["safari"]
plan=[(p,projection,c,z) for p in profiles for projection in ("mercator","globe") for c in controls for z in (-.1,0,3,4,5,6,7)]
if a.safari_prefix is not None:
    assert 0<a.safari_prefix<=len(plan)
    plan=plan[:a.safari_prefix]
actual=[tuple(row[k] for k in ("profile","projection","name","zoom")) for row in r["samples"]]
assert actual==plan, "incomplete or changed case plan"
assert a.safari_prefix is not None or len(r["appSamples"])==18
bad=[]
for i,row in enumerate(r["samples"]):
    expected=controls[row["name"]]["chainIdsByZoom"][str(min(6,max(0,math.floor(row["zoom"]))))]
    assert len(expected)==len(set(expected))>0
    ids=row["ids"]
    missing=sorted(set(expected)-set(ids));unexpected=sorted(set(ids)-set(expected))
    if missing or unexpected or len(ids)!=len(set(ids)) or row["painted"]<=0 or abs(row["cameraZoom"]-row["zoom"])>=.001:
        bad.append({"index":i,"case":actual[i],"missing":missing,"unexpected":unexpected,"expected":len(expected),"observed":len(ids),"duplicateIds":len(ids)-len(set(ids)),"latencyMs":row["latencyMs"],"painted":row["painted"]})
a.receipt.write_text(json.dumps({"generation":m["generation"],"cases":len(plan),"complete":len(plan)-len(bad),"failures":bad},indent=2)+"\n")
print(f"{len(plan)-len(bad)}/{len(plan)} exact reference-chain sets; {len(bad)} failures")
raise SystemExit(bool(bad))
