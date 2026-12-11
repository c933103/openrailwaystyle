import sys
from pathlib import Path
p=Path(sys.argv[1]);s=p.read_text();mode=sys.argv[2]
if mode=='lazy':
 s=s.replace("const bands = new Map(), cells = new Map();","const bands = new Map(), rows = new Map();")
 s=s.replace('''    for (let x = Math.floor((Math.min(a[0],b[0])-padX)*CELL); x <= Math.floor((Math.max(a[0],b[0])+padX)*CELL); x++)
      for (let y = Math.floor((south-PAD)*CELL); y <= Math.floor((north+PAD)*CELL); y++) add(cells, `${x},${y}`, s);''','''    const rowEntry = [Math.floor((Math.min(a[0],b[0])-padX)*CELL),
                      Math.floor((Math.max(a[0],b[0])+padX)*CELL),s];
    for (let y = Math.floor((south-PAD)*CELL); y <= Math.floor((north+PAD)*CELL); y++) add(rows,y,rowEntry);'''.replace('\\',''))
 # Inline JS template has dollar escaping when transported; fail closed on mismatch.
 assert 'const rowEntry =' in s
 s=s.replace('return {bands, cells, uniform: new Map()};','return {bands, rows, cells: new Map(), uniform: new Map()};')
 a="  const key = `${Math.floor(lon*CELL)},${Math.floor(lat*CELL)}`, near = zone.cells.get(key);".replace('\\','')
 assert a in s
 s=s.replace(a,'''  const x = Math.floor(lon*CELL), y = Math.floor(lat*CELL), key = `${x},${y}`;
  let near = zone.cells.get(key);
  if (near === undefined && !zone.uniform.has(key)) {
    near = (zone.rows.get(y) || []).filter(row => row[0] <= x && x <= row[1]).map(row=>row[2]);
    if (near.length) {
      if (zone.cells.size === 256) zone.cells.delete(zone.cells.keys().next().value);
      zone.cells.set(key, near);
    } else near = undefined;
  }'''.replace('\\',''))
elif mode!='control':raise Exception(mode)
if len(sys.argv)==4 and sys.argv[3]=='timed':
 a='  zones ||= {inland: index(...INLAND), cjkv: index(...CJKV), zh: index(...CHINESE)};'
 assert a in s
 s=s.replace(a,'''  if (!zones) {
    const start=performance.now();
    zones = {inland: index(...INLAND), cjkv: index(...CJKV), zh: index(...CHINESE)};
    performance.measure('atlas-stage:han-cold-index',{start,detail:{key:'zones'}});
  }''')
 a='  areas ||= Object.entries(AREAS).map(([code, polygons]) => [code, index(polygons, [], 10000)]);'
 assert a in s
 s=s.replace(a,'''  if (!areas) {
    const start=performance.now();
    areas = Object.entries(AREAS).map(([code, polygons]) => [code, index(polygons, [], 10000)]);
    performance.measure('atlas-stage:han-cold-index',{start,detail:{key:'areas'}});
  }''')
p.write_text(s)
