from collections import Counter
import json, pathlib, statistics, sys

def rel(ms,first):return round(ms-first,1)
def visible(f):
    return all(61<x<1259 and 27<y<733 for x,y in f['projected'])
def ink(f):
    x=f['pixels']
    return [key for key in ('curated','provider','providerAtCurated','fallback') if x[key]>4]
def rowout(r):
    if r.get('fixtureError'):return {'test':r['test'],'error':r['fixtureError']}
    a=r['lifecycle']; out={}
    for phase in dict.fromkeys(f['phase'] for f in a['frames']):
        F=[f for f in a['frames'] if f['phase']==phase]; start=F[0]['ms']
        valid=[f for f in F if visible(f) and (f['pixels']['neighbour']>4 or f['pixels']['fallbackNeighbour']>4)]
        used=[(f,ink(f)) for f in valid]
        placements=[m for p,m in a['placementMs'] if p==phase]
        bucket=[x for x in a.get('bucketChanges',[]) if x['phase']==phase and x['active']]
        replacements=[x for x in a.get('passReplacements',[]) if x['phase']==phase]
        out[phase]={
          'sampled':len(F),'controlVisible':len(valid),'blankTargetAtMs':[rel(f['ms'],start) for f,q in used if not q],
          'curatedAndProviderAtMs':[rel(f['ms'],start) for f,q in used if 'curated' in q and any(x.startswith('provider') for x in q)],
          'firstSourceInkAtMs':{k:next((rel(f['ms'],start) for f,q in used if k in q),None) for k in ('curated','provider','providerAtCurated','fallback')},
          'maxSampleGapMs':max([rel(y['ms'],x['ms']) for x,y in zip(F,F[1:])],default=None),
          'placementMedianAndMaxMs':[round(statistics.median(placements),3),round(max(placements),3)] if placements else None,
          'bucketChangesDuringActivePass':dict(Counter(x['layer'] for x in bucket)),
          'bucketChangesAfterSameLayerPlaced':dict(Counter(x['layer'] for x in bucket if x.get('alreadyPlaced'))),
          'activePassReplacements':len(replacements),
          'activePassReplacementsWithInputNativeForce':sum(x['nativeForce'] for x in replacements),
        }
    return {'test':r['test'],'pageErrors':r['errors'],'denseDrawn':a['denseDrawn'],
            'forcedHoldFrames':a.get('slicedFrames'),'activeSourceWrites':a.get('activeSends'),'phases':out}

for p in sorted(pathlib.Path(sys.argv[1]).glob('full-app-*.json')):
    a=json.loads(p.read_text())
    print(json.dumps({'arm':a['arm'],'baseSha256':a['base'],'instrumentedSha256':a['lib'],'cases':[rowout(x) for x in a['rows']]},sort_keys=True))
