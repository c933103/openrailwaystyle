import hashlib,json,zipfile,zlib,sys
from pathlib import Path
base=Path(sys.argv[1]);out=Path(sys.argv[2])
files=[p for p in sorted(base.rglob('*')) if p.is_file() and 'firefox' not in p.parts]
for p in out.glob('part-*.zip'):p.unlink()
groups=[];g=[];size=0
for p in files:
 b=p.read_bytes();est=len(zlib.compress(b,6))+256
 if g and size+est>190000:groups.append(g);g=[];size=0
 g.append((p,b));size+=est
if g:groups.append(g)
manifest=[]
for i,g in enumerate(groups,1):
 zpath=out/f'part-{i:02d}.zip'
 with zipfile.ZipFile(zpath,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
  for p,b in g:z.writestr(p.relative_to(base).as_posix(),b)
 with zipfile.ZipFile(zpath) as z:
  assert z.testzip() is None
  mem=[]
  for p,b in g:
   name=p.relative_to(base).as_posix();assert z.read(name)==b
   mem.append({'path':name,'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest(),'gitBlob':hashlib.sha1(f'blob {len(b)}\0'.encode()+b).hexdigest()})
 assert zpath.stat().st_size<250000
 manifest.append({'file':zpath.name,'bytes':zpath.stat().st_size,'sha256':hashlib.sha256(zpath.read_bytes()).hexdigest(),'members':mem})
(out/'part-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
print(len(groups),sum(len(x['members']) for x in manifest),'files')
