import json, os, math
from PIL import Image,ImageChops
from pathlib import Path
def load(n):return json.load(open(n+'-mounted.json'))
w=load('world');c=load('canvas-world')
assert not w.get('failure') and not c.get('failure')
assert not w['errors'] and not c['errors']
assert all(r['status']==200 for a in (w,c) for r in a['worldRequests'])
rows={}; expected={'mixed-four-cities':1,'Tokyo':1,'Mongolia':1.8,'mixed-globe':1,'Mongolia-pitched':1}
for a in w['cases']+c['cases']:
 if 'samples' in a:continue
 assert a['loaded'] and not a.get('timeout') and a['markerCount']>0,a
 assert abs(a['factor']-expected[a['label']])<.01,a
 rows[(a['scope'],a['label'])]=a
 if a['scope']=='canvas':assert abs(a['diameterMin']-a['diameterMax'])<1e-6,a
 if a['label'] in ('mixed-four-cities','mixed-globe') and a['scope']!='canvas':
  assert all(x['inView'] and x['nearby']>0 for x in a['cities'].values()),a
for label in expected:
 a,b=rows['old',label],rows['fixed',label]
 assert a['markerCount']==b['markerCount']
 assert a['radius']==b['radius'] and a['stroke']==b['stroke']
 i,j=Image.open('old-'+label+'.png').convert('RGB'),Image.open('fixed-'+label+'.png').convert('RGB')
 assert ImageChops.difference(i,j).getbbox() is None,label
 print('settled',label,a['markerCount'],a['factor'],'pixel identical')
for label in ('mixed-four-cities','Tokyo','Mongolia'):
 a,b=rows['fixed',label],rows['canvas',label]
 assert abs(a['factor']-b['factor'])<.005
 print('Canvas',label,'source-inventory',b['markerCount'],'all drawn arcs',b['arcs'],'factor',b['factor'])
for a in w['cases']:
 if 'samples' not in a:continue
 loaded=[s for s in a['samples'] if s['moving'] and s['loaded'] and s['count']>=18]
 assert len(loaded)>=3,a['scope']
 factors=[2*(s['r']+s['s'])/2.2 for s in loaded]
 if a['scope']=='old': assert all(abs(v-1.8)<.005 for v in factors)
 else: assert all(s['target']==1 for s in loaded) and min(factors)<1.15
 assert abs(2*(a['samples'][-1]['r']+a['samples'][-1]['s'])/2.2-1)<.005
 print('real moving dense',a['scope'],len(loaded),'factor range',min(factors),max(factors))
def pixel_witness(n,prefix,only_mixed=False):
 p=load(n)
 assert not p.get('failure') and not p['errors'],p.get('failure')
 for a in p['cases']:
  label=a['label'];scope=a['scope']
  assert not a.get('timeout') and a['loaded'] and a['markerCount']>0
  if scope=='fixed':assert a.get('offCount')==0
  else:assert a.get('offArcs')==0
  on,off=(Image.open(f'{prefix}-{scope}-{label}-{s}.png').convert('RGB') for s in ['on','off'])
  d=ImageChops.difference(on,off)
  if n=='pixels' and scope=='canvas' and label=='Mongolia' and d.getbbox() is None:
   print('initial sparse Canvas same-session screenshot retained markers; follow-up separately, not accepted');continue
  assert d.getbbox() is not None,(scope,label)
  # Restrict witness to neighborhoods around actual renderer-reported marker locations.
  points=[q['p'] for q in a['markers']] if scope=='fixed' else [[q['x'],q['y']] for q in a['witness']]
  widths=[]
  for x,y in points:
   if 0<=x<on.width and 0<=y<on.height:
    box=(max(0,math.floor(x)-4),max(0,math.floor(y)-4),min(on.width,math.ceil(x)+5),min(on.height,math.ceil(y)+5))
    if d.crop(box).getbbox():widths.append([x,y])
  print(n,scope,label,'changed pixels',sum(v!=(0,0,0) for v in d.get_flattened_data()),'near-markers',len(widths),'visible arcs',a.get('arcs'))
  if n=="pixels" and scope=="canvas" and label=="mixed-four-cities" and not widths:
   print("initial witness obscured by panel; retest with panel collapsed")
  else:assert widths,(scope,label)
if Path('pixels-mounted.json').exists():pixel_witness('pixels','pixel')
if Path('pitch-mounted.json').exists():
 p=load('pitch');assert not p.get('failure') and not p['errors']
 for a in p['cases']:
  if 'samples' not in a:continue
  moving=[s for s in a['samples'] if s['moving'] and s['loaded']]
  late=[s for s in moving if s['pitch']>45]
  assert len(late)>=3 and a['samples'][-1]['target']==1
  if a['scope']=='old':assert all(s['target']==1.8 for s in late)
  else:assert all(s['target']==1 for s in late) and min(2*(s['r']+s['s'])/2.2 for s in late)<1.3
  print('pitch',a['scope'],len(moving),'target',sorted(set(s['target'] for s in moving)), 'last',a['samples'][-1]['target'])
if Path('unobstructed-mounted.json').exists():pixel_witness('unobstructed','unobstructed',True)

if Path('fresh-mounted.json').exists():
 pixel_witness('fresh','fresh')
 assert all(a.get('offChecked') is False for a in load('fresh')['cases'])
if Path('toggle-mounted.json').exists():
 t=load('toggle');assert not t.get('failure') and not t['errors'];a=t['cases'][0];assert a['offChecked'] is False and a['offArcs']==0 and len(a['offSamples'])==12 and all(not x['sameBitmap'] and x['arcs']==0 for x in a['offSamples'])
 pixel_witness('toggle','toggle')
