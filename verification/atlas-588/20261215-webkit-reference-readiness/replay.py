"""Bound a pinned Atlas reference check without querying upstream map providers."""
import argparse
import hashlib
import os
from pathlib import Path
import subprocess
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, unquote, urlsplit
from urllib.request import urlretrieve
from concurrent.futures import ThreadPoolExecutor

REFERENCE = '7b88c21df4be1430ceb05946e97119056aea8ad0'
VENDOR_SHA256 = '0c50f49ef1c8edf21103b7c44faeb693579beb7c4f897d09384b9674482ed31d'
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('checkout', type=Path)
parser.add_argument('work', type=Path)
parser.add_argument('--mode', choices=['paris', 'direct', 'prefix'], default='paris')
args = parser.parse_args()
repo = args.checkout.resolve()
work = args.work.resolve()
work.mkdir(parents=True, exist_ok=True)
data_dir = work / 'data'
styles = repo / 'styles'
vendor = styles / 'vendor/maplibre-gl-5.24.0-atlas.11.js'
assert hashlib.sha256(vendor.read_bytes()).hexdigest() == VENDOR_SHA256
pin_file = 'prefix-blobs.txt' if args.mode == 'prefix' else 'paris-blobs.txt'

def transfer(entry):
    digest, name = entry.split()
    path = data_dir / name
    assert path.resolve().is_relative_to(data_dir.resolve())
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        part = path.with_suffix(path.suffix + '.tmp')
        urlretrieve(f'https://raw.githubusercontent.com/c933103/openrailwaystyle/{REFERENCE}/{quote(name)}', part)
        part.rename(path)
    body = path.read_bytes()
    assert hashlib.sha1(f'blob {len(body)}\0'.encode() + body).hexdigest() == digest, name

with ThreadPoolExecutor(max_workers=5) as pool:
    for result in pool.map(transfer, Path(__file__).with_name(pin_file).read_text().splitlines()):
        pass

prefix = 'data/mainline-reference/'
class Fixture(SimpleHTTPRequestHandler):
    def translate_path(self, url):
        path = unquote(urlsplit(url).path).lstrip('/')
        root = data_dir if path.startswith(prefix) else styles
        candidate = (root / (path.removeprefix(prefix))).resolve()
        return str(candidate) if candidate.is_relative_to(root) else '/nonexistent'

src = (repo / 'scripts/check-mainline-reference-browser.mjs').read_text()
src = src.split('const latencies=')[0].replace("from './", f"from '{repo}/scripts/")
start = src.index('for(const profile of [')
body = src.index("checkpoint={phase:'profile setup'", start)
cases = ("controls=controls.slice(0,controls.findIndex(c=>c.name==='France–Paris')+1);assert.equal(controls.length,11);"
    if args.mode == 'prefix' else "controls=controls.filter(c=>c.name==='France–Paris');assert.equal(controls.length,1);")
src = src[:start] + cases + "\nfor(const profile of [{name:'safari',engine:'webkit',width:390,height:450}]){\n " + src[body:]
src = src.replace("['mercator','globe']", "['mercator']")
if args.mode != 'prefix':
    src = src.replace('center:[139.75,35.68],zoom:6,fadeDuration:0', 'center:[2.35,48.85],zoom:4,fadeDuration:0')
else:
    src = src.replace('let closing=false,primaryError;', 'let closing=false,primaryError,lastBeat=null;')
    src = src.replace('await page.addScriptTag({url:library});', """await page.addScriptTag({url:library});
    await page.exposeFunction('atlasEvidenceBeat',n=>{lastBeat={n,host:Date.now()};});
    await page.evaluate(()=>{window.atlasBeat=0;setInterval(()=>atlasEvidenceBeat(++window.atlasBeat),250);});""")
    src = src.replace('const failure={profile:', 'const failure={lastBeat,heartbeatLagMs:lastBeat?Date.now()-lastBeat.host:null,profile:')
if args.mode == 'direct':
    src = src.replace('for(const zoom of [-.1,0,3,4,5,6,7])', 'for(const zoom of [6,7])')
test = work / 'run-reference.mjs'
test.write_text(src + "\nstopWatchdog(); console.log('BOUNDED_COMPLETE',JSON.stringify({samples,profiles}));\n")
with ThreadingHTTPServer(('127.0.0.1', 0), Fixture) as server:
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    address, port = server.server_address
    try:
        subprocess.run(['node',str(test),'--published'], cwd=work,
                       env=dict(os.environ, MAP_BASE_URL=f'http://{address}:{port}/'), check=True, timeout=180)
    finally:
        server.shutdown()
