import hashlib, pathlib, sys
from pathlib import Path
stock=Path(sys.argv[1]).read_bytes()
assert hashlib.sha256(stock).hexdigest()=='bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86'
bad=b'r=i-55296<<10|r-56320|65536,i=null'
good=b'r=((i-55296)<<10)+(r-56320)+65536,i=null'
assert stock.count(bad)==1
expected=stock.replace(bad,good,1)
assert hashlib.sha256(expected).hexdigest()=='0c50f49ef1c8edf21103b7c44faeb693579beb7c4f897d09384b9674482ed31d'
Path(sys.argv[2]).write_bytes(expected)
