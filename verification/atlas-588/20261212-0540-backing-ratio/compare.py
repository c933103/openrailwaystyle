import collections, hashlib, json, pathlib, subprocess, sys, statistics
from PIL import Image
root=pathlib.Path(sys.argv[1])
canonical=lambda v:json.dumps(v,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()
h=lambda v:hashlib.sha256(canonical(v)).hexdigest()
scores=json.loads(subprocess.check_output([sys.executable,str(root/'score-original.py'),str(root)]))
rows=[]
for a in scores['full_app']:
 p=root/a['arm']; s=json.loads((p/'sample-chromium-0-webgl.json').read_bytes()); im=Image.open(p/'webgl-0-cold.png').convert('RGBA')
 row=dict(dpr=s['deviceScaleFactor'],forcedBackingRatio=s.get('forcedBackingRatio',0),width=im.width,height=im.height,gpu=s.get('gpu',{}).get('devices',[]),canvas=s['milestones'][0]['settled']['canvases'],
  inputs=h(sorted((v[1],v[2],v[-1]) for v in s['ledger'])),shader=s.get('gpu',{}).get('auxAttributes',{}).get('glRenderer'),**a)
 row['solidRailPixels']=sum(n for n,color in im.getcolors(im.width*im.height) if color[:3]==(215,25,28));rows.append(row)
groups={}
for scale in [1,2]:
 arm=[x for x in rows if (x['forcedBackingRatio'] or x['dpr'])==scale]; big=[max((e['duration_ms'] for e in x['renderer_stops']),default=0) for x in arm]; f=[x['first_feature_poll_ms'] for x in arm]
 groups[scale]=dict(n=len(arm),pixels=sorted({x['canvas'][0]['width']*x['canvas'][0]['height'] for x in arm}),compositor_stops=big,witness_ms=f,median_stop=statistics.median(big) if big else None,median_witness=statistics.median(f) if f else None)
print(json.dumps(dict(groups=groups,rows=rows),indent=2,sort_keys=True))
