"""Create unscaled pixel witnesses, retaining all measured receipts."""
from pathlib import Path
from PIL import Image
import shutil,sys
a,b=map(Path,sys.argv[1:3])
for group in ('stock','prior','full','layout-only','authored','coupled','left','guard'):
    for p in sorted((a/group).rglob('*')):
        if not p.is_file() or (p.suffix!='.png' and p.name not in ('receipt.json','ink.json')): continue
        out=b/p.relative_to(a)
        out.parent.mkdir(exist_ok=True,parents=True)
        if p.suffix=='.png':
            image=Image.open(p).convert('RGB')
            assert image.size==(820,550),p
            image.crop((170,170,680,445)).save(out,optimize=True)
        else:
            if not p.stat().st_size: raise ValueError(f'missing receipt {p}')
            shutil.copyfile(p,out)
