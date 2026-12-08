import base64, json, sys
from pathlib import Path
from PIL import Image, ImageChops
root=Path(sys.argv[1])
variant=sys.argv[2] if len(sys.argv)>2 else 'gl'
folder='frames' if variant=='gl' else variant+'-frames'
j=json.loads((root/(variant+'.json')).read_text())
def gl(value):
    if not value or not value.get('bytes'): return
    dim=(value['width'],value['height'])
    return Image.frombytes('RGBA',dim,base64.b64decode(value['bytes'])).transpose(Image.Transpose.FLIP_TOP_BOTTOM).convert('RGB')
def delta(a,b):
    if a is None or b is None or a.size!=b.size: return None
    d=ImageChops.difference(a,b)
    return {'pixels':sum(v!=(0,0,0) for v in d.get_flattened_data()),'box':d.getbbox()}
def shots(t,stage):
    key=f"{t['renderer']}-{t['viewport']['width']}-{t['repeat']}-{stage}.png"
    return Image.open(root/folder/key).convert('RGB').crop((440,366,590,420))
for t in j['motions']:
    prior,ret=t['glBaseline'],t['glReturned']
    ba,ra=gl(prior.get('final')),gl(ret.get('final'))
    p=shots(t,'baseline-settled'); r=shots(t,'after-1600ms')
    post=shots(t,'post-gl-probe')
    pb=shots(t,'post-baseline-gl-probe')
    rows={}
    for name,packet in [('baseline',prior),('returned',ret)]:
        rows[name]=[{k:s[k] for k in ('layer','coords','drawCount')}|{'paintedPixels':delta(gl(s.get('before')),gl(s.get('after'))),'calls':s.get('calls')} for s in packet.get('segments',[])]
    pa=t.get('glPassive') or {}
    passive=gl((pa.get('last') or {}).get('frame'))
    trace=t.get('placementTrace') or []
    natural=[x for x in trace if x.get('after') and x['after']['now']<t['beforeRepaintAt']]
    forced=[x for x in trace if x.get('after') and x['after']['now']>=t['beforeRepaintAt']]
    def placement(row):
        if not row:return None
        return {'result':row['result'],'commitChanged':row['before']['commit']!=row['after']['commit'],'before':row['before'],'after':row['after']}
    print(json.dumps(dict(passiveGlDifference=delta(ba,passive),screenVsPassiveGl=delta(r,passive),passiveHashes=pa.get('log'),lastNaturalPlacement=placement(natural[-1] if natural else None),firstExtraPlacement=placement(forced[0] if forced else None),repeat=t['repeat'],screen=delta(p,r),glDifference=delta(ba,ra),screenAfterProbe=delta(p,post),baselineProbeChanged=delta(p,pb),returnProbeChanged=delta(r,post),glForced=[prior['forced'],ret['forced']],screenVsGl=[delta(pb,ba),delta(post,ra)],alpha=[(x.get('final') or {}).get('alphaNonzero') for x in (prior,ret)],held=len(t['held']),aborted=sum(x['closedAt'] is not None and x['releasedAt'] is None for x in t['held']),glSegments=rows)))
