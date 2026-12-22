import json, zipfile
p='context.zip'
with zipfile.ZipFile(p) as z:
    names=set(z.namelist())
    for cap,depth in [('south',20),('south',3000),('north',20),('north',3000)]:
        name=f'polar-depth-first-frames-{cap}-{depth}.json'
        if name not in names:
            print(cap,depth,'no first-frame receipt');continue
        start=json.loads(z.read(name))
        expected=start['expected']
        pixels=[]
        for lat in ['85.1','88.5','89.9','89.99999','90']:
            for pitch in [60,82,85]:
                name=f'polar-depth-{cap}-{depth}-lat{lat}-pitch{pitch}.json'
                if name not in names: continue
                x=json.loads(z.read(name))
                assert all(abs(x['pixel'][i]-expected[i])<=5 for i in range(3))
                assert x['pixel'][3]==255 and x['terrain']['source']=='terrain3d' and x['errors']==[]
                assert x['depthDraw']['glError']==0
                pixels.append((lat,pitch,x['pixel'],x['draws']))
        print(cap,depth,f'{len(pixels)}/15 tilted receipts pass palette, terrain, alpha, GL and errors;', 'last', pixels[-1] if pixels else None)
