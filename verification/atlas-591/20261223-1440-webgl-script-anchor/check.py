import json, pathlib, math
root=pathlib.Path(__file__).resolve().parent

def read(name):
 s=(root/name).read_text(); data=json.loads(s[s.index('[\n'):]); assert len(data)==5
 assert all(x['onRail'] and x['counts']['marker']['n']>=12 and x['counts']['traditional']['n']>=30 and x['verticalHeight']>x['verticalWidth'] for x in data)
 assert all(x['counts']['horizontal']['n']>=20 for x in data[1:])
 b=data[0]
 return data, [(round(x['dx']-b['dx'],5),round(x['dy']-b['dy'],5)) for x in data]
b,d=read('baseline.log'); assert max(abs(x) for x,y in d)>50 and max(abs(y) for x,y in d)>=48
print('Combined stock label, five cases:',d)
for f in ('split.log','bottom.log','left.log','right.log'):
 data, d=read(f); assert all(abs(x)<1 and abs(y)<1 for x,y in d)
 assert all(x['counts']['traditional']['n']==data[0]['counts']['traditional']['n'] for x in data)
 print(f, d, 'traditional ink:',data[0]['counts']['traditional']['n'])
