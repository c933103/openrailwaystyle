import sys, hashlib
from pathlib import Path
from PIL import Image, ImageChops
# Keep expansion bounded to the documented exact frame size and manifest.
root=Path(sys.argv[1])
manifest=Path(sys.argv[2])
with Image.open(root/'reference.png') as im:
    base=im.convert('RGB')
    assert base.size==(820,550)
a=base.tobytes()
lines=manifest.read_text().splitlines()
assert len(lines)==120
for line in lines:
    digest,relative=line.split('  ',1)
    p=Path(relative)
    assert not p.is_absolute() and '..' not in p.parts and p.suffix=='.png'
    delta=(root/p.with_suffix('.xor')).read_bytes()
    assert len(a)==len(delta)==3*820*550
    original=bytes(x^y for x,y in zip(a,delta))
    assert hashlib.sha256(original).hexdigest()==digest, relative
    Image.frombytes('RGB',base.size,original).save(root/p)
print('Verified and restored 120 exact RGB frames')
