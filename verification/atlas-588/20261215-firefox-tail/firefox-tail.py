import hashlib, json, math, pathlib, statistics

def q(a, fraction=.95):
    a=sorted(a)
    return round(a[math.ceil(len(a)*fraction)-1],2)
def stats(paints):
    t0=paints[0]['t']
    def row(a):
        return dict(n=len(a),median=q([x['ms'] for x in a],.5),p95=q([x['ms'] for x in a]),max=max(x['ms'] for x in a),gte34=sum(x['ms']>=34 for x in a))
    tails=[]
    for i,p in enumerate(paints):
        if p['ms']>=34:
            tails.append(dict(i=i,elapsed=round(p['t']-t0,2),ms=p['ms'],index=p.get('stationIndex'),background=p['background']))
    return dict(all=row(paints),exclude_first_8=row(paints[8:]),exclude_first_400ms=row([x for x in paints if x['t']-t0>=400]),tails=tails,paint_gap_p95=q([b['t']-a['t'] for a,b in zip(paints,paints[1:])]))
files={}
rgba=None
expected={'exact':'efcd5928ebb4264588d71b501f72a039ccaaa5d774663d33414416b9641f5257','index':'f464130d14f510cf75daff438bfa5af76835ffe7726d3c0c42288eb2634cc4d5','diag':'31f10756a16a176959304aac6675b348e4f0227d6b177167da716b5e7fb674e1'}
for f in sorted(pathlib.Path('.').glob('firefox-768-mixed-*.json')):
    o=json.loads(f.read_bytes()); arm=f.stem.split('-')[3]; assert o['sha']==expected[arm]
    run,=o['runs']; assert len(run['held'])==2 and sorted(run['delivered'])==sorted(run['held'])
    vis={k:v for k,v in run['visual'].items() if k!='pixel'}
    rgba=vis if rgba is None else rgba
    assert vis==rgba
    item=stats(run['pending']['paint']); item.update(raf_p95=q(run['pending']['gaps']),gc=run['gc'],archive_sha256=hashlib.sha256(f.read_bytes()).hexdigest())
    files[f.name]=item
assert len(files)==5
print(json.dumps(files,indent=2))
