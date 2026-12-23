from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
import numpy as np
from scipy.ndimage import distance_transform_edt
import json, collections
def vi(v):
 r=bytearray()
 while v>127:r.append((v&127)|128);v>>=7
 return bytes(r+bytes([v]))
def f(t,v):return vi(t<<3)+vi(v)
def d(t,v):return vi((t<<3)|2)+vi(len(v))+v
def sg(x):return x*2 if x>=0 else -x*2-1
chars=set('Distinct station Tolgoit Tavan Shar Sükhbaatar '+''.join(''.join(str(v) for v in s['provider'].values()) for s in json.load(open('previous/fixture-cross-data.json'))['stations'].values()))
groups=collections.defaultdict(set)
for c in chars:groups[(ord(c)//256)*256].add(c)
for start,cs in groups.items():
 path='/usr/share/fonts/truetype/noto/NotoSansMongolian-Regular.ttf' if start==6144 else '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
 font=ImageFont.truetype(path,24,layout_engine=ImageFont.Layout.BASIC);a,_=font.getmetrics();name=f'{start}-{start+255}';stack=d(1,b'Noto Sans Bold')+d(2,name.encode())
 for c in sorted(cs):
  if ord(c)<32:continue
  l,t,r,b=font.getbbox(c,anchor='ls');w,h=r-l,b-t
  mask=Image.new('L',(w+6,h+6));ImageDraw.Draw(mask).text((3-l,3-t),c,font=font,fill=255,anchor='ls')
  inside=np.asarray(mask)>=128
  bitmap=np.clip(np.round(255*(.75-(distance_transform_edt(~inside)-distance_transform_edt(inside))/8)),0,255).astype('uint8').tobytes() if inside.any() else bytes((w+6)*(h+6))
  glyph=f(1,ord(c))+d(2,bitmap)+f(3,w)+f(4,h)+f(5,sg(l))+f(6,sg(-t-a))+f(7,round(font.getlength(c)))
  stack+=d(3,glyph)
 Path('glyphs/'+name+'.pbf').write_bytes(d(1,stack))
