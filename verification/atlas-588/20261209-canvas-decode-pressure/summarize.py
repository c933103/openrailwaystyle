import glob,json,math,statistics,sys
def gaps(a):return [round(y-x,2) for x,y in zip(a,a[1:])]
def p95(a):return sorted(a)[math.ceil(len(a)*.95)-1] if a else None
for f in sorted(glob.glob(sys.argv[1] if len(sys.argv)>1 else '/tmp/v3-atlas1640-*.json')):
 d=json.load(open(f));t=d['trial']; starts=[e for e in t if e['action']=='respond' and e['phase']=='start' and e['path'].startswith('/railway_line_high,')]; fresh=d['fresh']; print(f.split('/')[-1], 'cold',round(d.get('cold',{}).get('at',0),2),'center-wire',next((e['ms'] for e in starts if e['path'].endswith('/32768/32768')),None),'startbytes',sum(e['bytes'] for e in starts),'startn',len(starts),'returnbytes',sum(e['bytes'] for e in fresh),'paint',d['final'],'closed',d['wireClosed'])
 for k,a in d['cadence'].items():
  for phase,b in a.items():
   g=gaps(b)
   if g:print(' ',k,phase,'n',len(g),'p95',p95(g),'max',max(g))
