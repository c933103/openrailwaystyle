import sys,xml.etree.ElementTree as E,json,hashlib,math
from pathlib import Path
for name,station,stop,area in [('tavan',10073768618,10073768619,14655401),('tolgoit',1317293828,10073768626,14655668)]:
 path=Path(name+'.osm'); root=E.parse(path).getroot()
 all_elements=list(root)
 if name=='tolgoit': all_elements+=list(E.parse('tolgoit-node.osm').getroot())
 nodes={int(e.attrib['id']):e for e in all_elements if e.tag=='node'}
 def tags(e):
  return {i.attrib['k']:i.attrib['v'] for i in e.findall('tag')}
 def base(e): return {'type':e.tag,'id':int(e.attrib['id']),'version':int(e.attrib['version']),'timestamp':e.attrib['timestamp'],'tags':tags(e)}
 def point(e):return {'lon':float(e.attrib['lon']),'lat':float(e.attrib['lat'])}
 def node(id):return {**base(nodes[id]),**point(nodes[id])}
 p=point(nodes[station])
 def xy(p2): return (111195*math.cos(math.radians(p['lat']))*(p2['lon']-p['lon']),111195*(p2['lat']-p['lat']))
 def distance(a,b):
  x,y=xy(a);X,Y=xy(b);dx=X-x;dy=Y-y;f=max(0,min(1,-(x*dx+y*dy)/(dx*dx+dy*dy))) if dx or dy else 0
  return math.hypot(x+f*dx,y+f*dy)
 e=next(e for e in all_elements if e.tag=='relation' and int(e.attrib['id'])==area)
 relation={**base(e),'members':[{'type':i.attrib['type'],'ref':int(i.attrib['ref']),'role':i.attrib['role']} for i in e.findall('member')]}
 platform_ids={x['ref'] for x in relation['members'] if x['type']=='way' and x['role']=='platform'}
 ways=[]
 for e in all_elements:
  if e.tag!='way':continue
  t=tags(e);i=int(e.attrib['id']);refs=[int(n.attrib['ref']) for n in e.findall('nd')]
  if i not in platform_ids and t.get('railway') not in ['rail','subway','light_rail','tram','monorail','funicular','miniature','narrow_gauge']:continue
  if any(n not in nodes for n in refs):continue
  geom=[point(nodes[n]) for n in refs];d=min(distance(a,b) for a,b in zip(geom,geom[1:])) if len(geom)>1 else 1e9
  if i in platform_ids or stop in refs or d<150:ways.append({**base(e),'nodes':refs,'geometry':geom})
 elements=[node(station),node(stop),relation,*ways]
 evidence={'station':station,'stop':stop,'area':area,'elements':elements,'license':'ODbL-1.0','source':'OpenStreetMap contributors; API 0.6 geographically bounded map, 2026-12-23 UTC','requests':[{'url':'https://api.openstreetmap.org/api/0.6/map?bbox='+('106.811,47.905,106.821,47.911' if name=='tavan' else '106.779,47.906,106.789,47.912'),'sha256':hashlib.sha256(path.read_bytes()).hexdigest()}]}
 if name=='tolgoit':evidence['requests'].append({'url':'https://api.openstreetmap.org/api/0.6/node/1317293828','sha256':hashlib.sha256(Path('tolgoit-node.osm').read_bytes()).hexdigest()})
 Path(name+'.json').write_text(json.dumps(evidence,ensure_ascii=False,indent=2)+'\n')
 print(name,len(elements),len(ways),len(Path(name+'.json').read_bytes()),math.hypot(*xy(point(nodes[stop]))))
