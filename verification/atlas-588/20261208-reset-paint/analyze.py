import json
from pathlib import Path
from PIL import Image, ImageChops
stages=('immediate','reset-held','after-700ms','after-1600ms')
def crop(f):
    p=Image.open(f).convert('RGB')
    w,h=p.size
    return p.crop((int(w*.1),int(h*.35),int(w*.9),int(h*.65)))
def rows(o,folder,variant):
    for t in o['motions']:
        width=t['viewport']['width']
        key=f"{t['renderer']}-{width}-{t['repeat']}"
        baseline=crop(folder/(key+'-baseline-settled.png'))
        delta={}
        for stage in stages:
            diff=ImageChops.difference(baseline,crop(folder/(key+'-'+stage+'.png')))
            delta[stage]={'pixels':sum(x!=(0,0,0) for x in diff.getdata()), 'roi_bounding_box':diff.getbbox()}
        held=t['held']
        yield dict(variant=variant, renderer=t['renderer'], viewport=t['viewport'], repeat=t['repeat'],
                   held=len(held), canceled_before_release=sum(x['closedAt'] is not None and x['releasedAt'] is None for x in held),
                   held_z17=t['h17'],held_z18=t['h18'],
                   initial_base_reads=sum(x['phase'].endswith(':install') for x in t['rails']),
                   later_base_reads=sum(not x['phase'].endswith(':install') for x in t['rails']),
                   initial=t['preCycle'], returned=t['later'], delta=delta)
def read(filename):
    return json.loads(Path(filename).read_text())
out=[]
for file,folder,variant in [('reset-audit.json','.','unmodified'),('symbol-normal.json','symbol-normal','bucket-instrumented'),('symbol-control.json','symbol-control','fixed-size-diagnostic')]:
    result=read(file)
    if not result['motions']: raise ValueError(file)
    out.extend(rows(result,Path(folder),variant))
print(json.dumps(out,indent=2))
