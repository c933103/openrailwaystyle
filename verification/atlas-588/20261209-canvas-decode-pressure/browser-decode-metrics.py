import collections
import json
import sys

for path in sys.argv[1:]:
    with open(path) as stream:
        run = json.load(stream)
    print(path, run['budget'], run['bundle'],
          'sentinel pixels:',run['cold']['blue'],run['final']['blue'],
          'fresh response bytes:',sum(row['bytes'] for row in run['fresh']),
          'obsolete socket closed:',run['wireClosed'])
    for phase in ('start','away','return'):
        counts=[row['decodes'] for row in run['cadence']['decode'] if row['phase']==phase]
        frames=run['cadence']['raf'][phase]
        largest=max((b-a for a,b in zip(frames,frames[1:])),default=0)
        print(phase,len(counts),sum(counts),sorted(collections.Counter(counts).items()),round(largest,1))
