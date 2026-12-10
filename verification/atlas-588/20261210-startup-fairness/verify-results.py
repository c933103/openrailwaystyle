import json, statistics, pathlib, collections
from glob import glob
groups=collections.defaultdict(list); raw={}; matrix={}
for glob_pattern, experiment in [('actual[123].json','pool'),('actual-flat[123].json','canvas'),('factorial[123].json','factorial')]:
  files=sorted(glob(glob_pattern)); assert len(files)==3
  for file in files:
    runs=json.load(open(file))
    assert len(runs)=={'pool':12,'canvas':4,'factorial':6}[experiment],file
    index={(x['policy'],x['renderer'],x['holdCount']):x for x in runs}
    def inventory(x): return sorted((y['path'],y.get('status',200),y['bytes']) for y in x['trace'])
    for x in runs:
      assert len(x['trace'])==8
      alt='candidate' if experiment=='pool' else 'renderer+pool'
      assert inventory(x)==inventory(index['baseline',x['renderer'],x['holdCount']]),(file,x)
      rail=[y for y in x['trace'] if '/railway_line_high,' in y['path']]
      stations=[y for y in x['trace'] if '/standard_railway_text_stations,' in y['path']]
      assert len(rail)==len(stations)==4
      origin=min(y['at'] for y in rail)
      witness=x['initial']; railPaint=witness.get('firstRail',witness.get('firstCanvasRail'))
      stamp=lambda v:None if v is None else round(v-origin,1)
      output={'delayMs':x['delayMs'],'renderer':x['renderer'],'policy':x['policy'],'holdCount':x['holdCount'],
          'firstStationAdmissionMs':stamp(min(y['at'] for y in stations)),
          'firstStationPaintOrQueryMs':stamp(witness['firstStation']),'firstRailPaintOrQueryMs':stamp(railPaint),
          'trace':[dict(y,status=y.get('status',200),at=stamp(y['at']),release=stamp(y['release'])) for y in x['trace']]}
      raw.setdefault(file,[]).append(output)
      groups[experiment,x['policy'],x['renderer'],x['holdCount']].append(output)
for key,rows in groups.items():
  metrics={}
  for k in ('firstStationAdmissionMs','firstStationPaintOrQueryMs','firstRailPaintOrQueryMs'):
     v=[x[k] for x in rows if x[k] is not None]
     metrics[k]=[min(v),round(statistics.median(v),1),max(v)] if v else None
  matrix['/'.join(map(str,key))]=metrics
print(json.dumps({'minMedianMax':matrix,'runs':raw},separators=(',',':')))
