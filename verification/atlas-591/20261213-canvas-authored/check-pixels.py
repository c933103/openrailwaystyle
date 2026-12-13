import json,sys
from pathlib import Path
from PIL import Image
from collections import Counter
root=Path(sys.argv[1])
checks=0
for folder in sorted(root.iterdir()):
 if not folder.is_dir(): continue
 for receipt in json.loads((folder/'receipt.json').read_text()):
    png=folder/('station-%d.png'%receipt['scenario'])
    with Image.open(png) as image:
      colors=Counter(image.convert('RGB').getdata())
      def count(t):return sum(n for rgb,n in colors.items() if sum((x-y)**2 for x,y in zip(rgb,t))<28**2)
      assert count((227,23,71))==receipt['marker']['n'],str(png)
      assert count((19,185,241))==receipt['marker']['rail'],str(png)
      assert (count((39,255,122))>30)==bool(receipt['frame']),str(png)
      checks+=1
assert checks==120,checks
print(f'{checks} full-size Canvas screenshots corroborate receipts')
