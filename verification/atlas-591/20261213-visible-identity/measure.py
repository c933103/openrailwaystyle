#!/usr/bin/env python3
"""Verify real pixel witnesses independently of the MapLibre query results."""
from pathlib import Path
from PIL import Image
import hashlib
import json
import sys

ROOT=Path(sys.argv[1])
CROP=(330, 56, 790, 505)

def hash_bytes(raw):
    return hashlib.sha256(raw).hexdigest()

def pixels(file):
    p=Image.open(file).convert("RGB")
    if p.size == (880,590):
        p=p.crop(CROP)
    elif p.size != (460,449):
        raise ValueError(f"Unexpected capture size at {file}")
    ink=[0,0,0]
    for r,g,b in p.getdata():
        if r>145 and r>=g+44 and r>=b+44:
            ink[0]+=1
        if g>97 and g>=r+43 and g>=b+23:
            ink[1]+=1
        if b>145 and b>=r+45 and b>=g+35:
            ink[2]+=1
    return p,ink

groups={}
for group in ("geojson","vector","seam"):
    members={}
    for kind in ("stock","candidate"):
        folder=ROOT/f"{group}-{kind}"
        rec=json.loads((folder/"placements.json").read_text())
        assert rec["source"] == ("geojson" if group=="geojson" else "vector")
        assert rec["seam"] is (group=="seam")
        assert rec["updated"] is (kind=="candidate")
        scenes={}
        for scene,features in rec["scenes"].items():
            img,ink=pixels(folder/(scene+".png"))
            counts={f["id"] for f in features}
            assert {"way-48123","node-48129"}<=counts # identical text, different station
            assert ink[0]>0 # independent visible provider labels always survive
            scenes[scene]={"features":sorted(counts),"ink":ink,"rgbSha256":hash_bytes(img.tobytes())}
        members[kind]=scenes
    for scene,a in members["stock"].items():
        b=members["candidate"][scene]
        expected=a["features"].copy()
        number=int(scene.split("-")[0])
        assert (("node-48120" in expected) == (number not in (2,4,9)))
        if number in (1,3,5,6,7):
            expected.remove("node-48123")
            assert b["ink"][0]<a["ink"][0],(group,scene,a,b)
            assert b["ink"][1]>0 and a["ink"][1]==b["ink"][1]
        else:
            assert a==b,(group,scene,a,b)
        assert b["features"]==expected,(group,scene,expected,b)
    groups[group]=members
print(json.dumps({"crop":CROP,"groups":groups},indent=2))
