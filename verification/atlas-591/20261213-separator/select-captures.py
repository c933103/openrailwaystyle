import shutil,sys
from pathlib import Path
from PIL import Image
source,dest=map(Path,sys.argv[1:3])
dest.mkdir(parents=True,exist_ok=True)
for p in sorted(source.iterdir()):
    if p.is_file():
        shutil.copyfile(p,dest/p.name)
        continue
    for q in sorted(p.glob('*.png')):
        if '-punct-' not in p.name and q.name not in {'station-0.png','station-4.png','motion-in.png','motion-return.png'}:
            continue
        target=dest/p.name/q.name
        target.parent.mkdir(parents=True,exist_ok=True)
        with Image.open(q) as im:
            im.convert('RGB').crop((120,175,820,550)).save(target,optimize=True)
