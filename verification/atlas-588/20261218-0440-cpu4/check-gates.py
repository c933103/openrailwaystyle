from pathlib import Path
from tempfile import TemporaryDirectory
import json,subprocess,sys
base=Path('.').resolve()
compare=Path(sys.argv[1]).resolve()
with TemporaryDirectory() as where:
    folder=Path(where)
    (folder/'stock-1.json').symlink_to(base/'stock-1.json')
    for name in ('settled-pixels','moving-sample','provider','inspection'):
        raw=json.loads((base/'skip-1.json').read_bytes())
        case=raw['cases'][0]; st=case['stages']
        if name=='settled-pixels': st['results'][0]['pixels']='0'*64
        if name=='moving-sample': st['motion']['cold']['samples'][0]='0'*64
        if name=='provider': case['external']=['https://unapproved.example/negative-control']
        if name=='inspection': st['results'][1]['inspection']['json']+=' '
        (folder/'skip-1.json').write_text(json.dumps(raw))
        r=subprocess.run([sys.executable, str(compare),'stock-1','skip-1'],cwd=folder,capture_output=True)
        assert r.returncode and b'AssertionError' in r.stderr, (name,r.stderr)
        print('correctly rejected:',name)
