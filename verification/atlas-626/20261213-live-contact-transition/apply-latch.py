"""Create a fixture-only vendor variant from the exact current-main atlas.10 JS."""
from hashlib import sha256
from pathlib import Path
import sys
src, dest = map(Path, sys.argv[1:3])
raw = src.read_bytes()
assert sha256(raw).hexdigest() == "bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86"
pairs = [
    (b"this._touches={},this._sum=new t.P(0,0)", b"this._touches={},this._sum=new t.P(0,0),this._atlasTouchPanMoved=false"),
    (b"this._sum._add(l),this._sum.mag()<this._clickTolerance?void 0:{around:r.div(n),panDelta:l}", b"this._sum._add(l),!this._atlasTouchPanMoved&&this._sum.mag()<this._clickTolerance?void 0:(this._atlasTouchPanMoved=true,{around:r.div(n),panDelta:l})"),
]
for old, new in pairs:
    assert raw.count(old) == 1
    raw = raw.replace(old, new)
assert sha256(raw).hexdigest() == "49dd2fcfce128ec126117ba39b96fad3131eb6bb3ad7a9a86523f413acfce611"
dest.write_bytes(raw)
