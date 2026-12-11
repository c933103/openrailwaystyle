from pathlib import Path
import sys
p=Path(sys.argv[1]);s=p.read_text()
for name in ('zones','areas'):
 a=next(l for l in s.splitlines() if l.startswith('  '+name+' ||= ')); expr=a.removeprefix('  '+name+' ||= ').removesuffix(';')
 s=s.replace(a,"  if (!"+name+") { const start=performance.now(); "+name+" = "+expr+"; performance.measure('atlas-stage:han-cold-index',{start,detail:{key:'"+name+"'}}); }")
p.write_text(s)
