import json,hashlib,statistics
from pathlib import Path
p=Path('results')
def load(n):return json.loads((p/n).read_text())
def digest(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()
summary={}
for name in ['stress-fade-failure.json','stress.json']:
 q=load(name);assert not q.get('error') and not q['outside'] and not q['pageErrors']
 rows=[]
 for s in q['snapshots']:
  a=s['allTransition'];f=s['final'];d=f['placementDurations'];ret=f['retirement']
  row={'fadeMs':s['fadeDuration'],'cycles':s['cycles'],'renderFrames':len(a),'blankAnyText':sum(x['targetTextPixels']['any']==0 for x in a),'blankSolidText':sum(x['targetTextPixels']['solid']==0 for x in a),'blankMarkers':sum(x['pixels']['source']+x['pixels']['visual']==0 for x in a),'dualMarkers':sum(x['pixels']['source']>0 and x['pixels']['visual']>0 for x in a),'blankNativeLabels':sum(not x['labels'] for x in a),'wrongInspectorRepresentation':sum(any(y['joined']!=(x['phase']=='joined') for y in x['inspector']) for x in a),'rawProviderReads':f['rawReads'],'retirements':len(ret),'retiredResidualTileEntries':sum(x['inView']+x['outOfView'] for x in ret),'retiredResidualMVTBytes':sum(x['rawBytes'] for x in ret),'retiredResidualBuckets':sum(x['bucketObjects'] for x in ret),'maxRawInViewTiles':max(t['join']['residency']['raw']['inView'] for t in s['stages'][1:]),'maxJoinedInViewTiles':max(t['join']['residency']['joined']['inView'] for t in s['stages'][1:]),'maxRawCachedTileEntries':max(t['raw']['residency']['raw']['outOfView'] for t in s['stages'][1:]),'maxRetainedMVTBytes':max(sum(v['rawBytes'] for v in t['join']['residency'].values()) for t in s['stages'][1:]),'placementThroughRenderMedianMs':statistics.median(d),'placementThroughRenderP95Ms':sorted(d)[int(.95*(len(d)-1))]}
  assert row['rawProviderReads']==9 and row['retirements']==s['cycles'] and row['retiredResidualTileEntries']==row['retiredResidualMVTBytes']==row['retiredResidualBuckets']==0
  assert row['blankMarkers']==row['dualMarkers']==row['blankNativeLabels']==row['wrongInspectorRepresentation']==0
  if name=='stress.json':assert row['blankAnyText']==row['blankSolidText']==0
  elif s['fadeDuration']==300:assert row['blankAnyText']>0
  rows.append(row)
 summary[name]=rows
for n in ['cohort-mounted.json','stale-final.json']:
 q=load(n);assert not q.get('error') and not q['outside'] and not q['pageErrors']
 a=[x for c in q['cases'] for x in c['transitions']]
 assert all(x['pixels']['source']+x['pixels']['visual']>0 and not (x['pixels']['source'] and x['pixels']['visual']) and x['labels'] for x in a)
 summary[n]={'cases':len(q['cases']),'directFallbackFrames':len(a)}
c=load('collision.json');assert not c['outside'] and not c['pageErrors']
rows={k:set(v['promoted']['control']) for k,v in c['out'].items()}
assert rows['baseline']==rows['gate'] and len(rows['baseline'])==78 and len(rows['no-gate'])==60
assert digest('screens/collision-baseline.png')==digest('screens/collision-gate.png')
summary['collision']={'baseline':78,'gate':78,'noGate':60,'gateSamePixels':True,'baselineSha256':digest('screens/collision-baseline.png')}
f={}
for n in ['fade-probe-snap.json','fade-probe-no-snap.json']:
 q=load(n);assert not q.get('error') and not q['outside'] and not q['pageErrors']
 a=q['snapshots'][0]['frames'];f[n]={'frames':len(a),'blankTarget':sum(x['targetTextPixels']['any']==0 for x in a),'controlDistinctCounts':sorted(set((x['probePixels']['any'],x['probePixels']['solid']) for x in a))}
assert f['fade-probe-snap.json']['blankTarget']==0 and f['fade-probe-no-snap.json']['blankTarget']>0
assert f['fade-probe-snap.json']['controlDistinctCounts']==f['fade-probe-no-snap.json']['controlDistinctCounts']==[(96,60)]
summary['independentProbe']=f
(p/'summary.json').write_text(json.dumps(summary,indent=2)+'\n');print(json.dumps(summary,indent=2))
