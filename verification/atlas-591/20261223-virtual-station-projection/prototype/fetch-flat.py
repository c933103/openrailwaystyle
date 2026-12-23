from pathlib import Path
from urllib.parse import urljoin
import urllib.request,concurrent.futures,re
root=Path('current'); ref='fa0721cfba45e47b4ea251a184513fbeee0a3b06'; base=f'https://raw.githubusercontent.com/c933103/openrailwaystyle/{ref}/'
pending={'styles/flat-mount.mjs'};seen=set()
def get(path):
 f=root/path
 if not f.exists():
  f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(urllib.request.urlopen(base+path,timeout=15).read())
 return path,re.findall(r'''(?:from\s*|import\s*|import\(\s*)['"]((?:\.\.?/)[^'"?]+)(?:\?[^'"]*)?['"]''',f.read_text())
while pending:
 work=pending-seen;seen.update(work);pending=set()
 with concurrent.futures.ThreadPoolExecutor(max_workers=8) as e:
  for path,deps in e.map(get, work):
   for d in deps:
    if d.endswith('.mjs'):pending.add(urljoin(path,d))
 pending-=seen
 print(len(seen),len(pending),flush=True)
