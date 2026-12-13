from pathlib import Path
from PIL import Image
import sys
root,out=map(Path,sys.argv[1:])
for n in ('base-edge','edge','base-right','right','base-center','center','ffbase-edge','ffedge','ffbase-right','ffright','ffbase-center','ffcenter','near'):
 src=root/n; loc=out/n;loc.mkdir(parents=True,exist_ok=True)
 for key in ['receipt.json','network.json']:(loc/key).write_bytes((src/key).read_bytes())
 for i in (2,3,7):
    with Image.open(src/f'station-{i}.png') as im: im.convert('RGB').crop((0,95,820,460)).save(loc/f'crop-{i}.webp',format='WEBP',lossless=True,method=4)
