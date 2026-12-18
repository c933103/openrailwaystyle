from pathlib import Path
import json
def capture(n):
 return json.loads(Path(n+'.json').read_text())
def frames(x):
 return x['series']['motion']['first']
def frame(x,k):
 return next(f for f in frames(x) if f['tag']==k)
def geom(f):
 return [f['inspection'],f['center'],f['transform'],
         [x for x in f['frame']['layerDraws'] if 'rail' in x[0] or '-dots' in x[0]]]
def h(f):
 return (f['tag'],f['h'],geom(f))
def stop(f):
 return [x for x in f['fonts']['events'] if x[0]=='invalidate']
def test(a,b,want,checks):
 x,y=capture(a),capture(b)
 before='before probe release';after='after probe no motion'
 u,v=frame(x,before),frame(x,after); w,z=frame(y,before),frame(y,after)
 assert u['fonts']['choice'] is None and w['fonts']['choice'] is None
 assert v['fonts']['choice'] is not None and z['fonts']['choice'] is not None
 assert [h(k) for k in frames(x)]==[h(k) for k in frames(y)]
 assert geom(u)==geom(v)==geom(w)==geom(z)
 assert x['stats']['font']==y['stats']['font']
 assert x['stats']['errors']==y['stats']['errors']==[]
 assert x['series']['results'][0]['reqs']==y['series']['results'][0]['reqs']
 redraw=[len(stop(v))-len(stop(u)),len(stop(z))-len(stop(w))]
 paints=[v['count']-u['count'],z['count']-w['count']]
 assert redraw==want and paints==want, (a,redraw,paints)
 if want==[1,0]:
  assert u['h']==v['h']==w['h']==z['h']
  assert not x['stats']['font'] and not v['fonts']['choice']['family']
 if checks=='korean':
  assert any(k['text']=='하라주쿠' for k in v['input']['layout'])
 if checks=='named':
  assert v['fonts']['choice']['family']=='Noto Sans CJK JP'
 if checks=='tc':
  assert u['h']!=v['h'] and 'zh-Hant' in v['fonts']['loaded']
  assert sum(k['event']=='request' for k in x['stats']['font'])==1
 return dict(redraw=redraw,paints=paints,checked_samples=len(frames(x)),rail_station_match=True)
out={}
for key,checks,want in [
 ('ja','', [1,0]),('ko','',[1,0]),('chrome-ja','',[1,0]),
 ('named','named',[1,1]),('tc','tc',[2,2]),('korean','korean',[1,0])]:
 a,b=('korean-old','korean-new') if key=='korean' else (f'final-old-{key}',f'final-new-{key}')
 out[key]=test(a,b,want,checks)
def jp(f):
 return next(q for q in f['input']['layout'] if q['text']=='原宿')
for n in ['ja-stub-normal','ja-named','ja-unnamed','tc-delay','tc-failure','tc-chromium']:
 d=capture(n);u=frame(d,'initial');v=frame(d,'return')
 assert geom(u)==geom(v)
 expected=n=='ja-stub-normal'
 assert (u['h']!=v['h'])==expected
 out[n]=dict(widths=[round(jp(x)['width'],4) for x in [u,v]],rail_station_match=True)
 if n.startswith('tc-'):
  a,b=frame(d,'before release'),frame(d,'after release no motion')
  assert geom(a)==geom(b) and not a['fonts']['loaded']
  assert (a['h']!=b['h'])==(n!='tc-failure')
  assert [x['event'] for x in d['stats']['font']]==['request','response']
  assert d['stats']['font'][0]['released'] is False and d['stats']['font'][1]['released'] is True
  out[n]['font_transfer_bytes']=d['stats']['font'][1]['served']
print(json.dumps(out,indent=2))
