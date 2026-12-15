from pathlib import Path
import json
def load(name): return [json.loads(s) for s in Path(name+'.jsonl').read_text().splitlines()]
base, control, stale, fixed = map(load,['trace','candidate-controls','generation','candidate'])
assert list(map(len,[base,control,stale,fixed])) == [20,20,3,3]
for a,b in zip(base,control):
 assert (a['type'],a['layout'],a['arm'])==(b['type'],b['layout'],b['arm'])
 assert a['last']==b['last'], (a['type'],a['layout'],a['arm'])
 assert sorted(set(map(tuple,a['source'])))==sorted(set(map(tuple,b['source'])))
for a,b in zip(stale,fixed):
 assert a['arm']==b['arm'] and not a['phaseChecks']['finalClean']
 assert a['phaseChecks']['staleInkFrames']>0 and b['phaseChecks']['staleInkFrames']==0
 assert b['phaseChecks']['finalClean'] and b['phaseChecks']['currentBeforeOldReply']
 assert a['afterFarReturn']==[1,2,3,4] and b['afterFarReturn']==b['afterReturn']
 assert a['browser']==b['browser'] and a['browser'].startswith('156')
 for v in (a,b):
  assert not v['blocked'] and not v['errors']
summary={
 'chromium':base[0]['browser'],
 'baselineVendorSha256':base[0]['vendorSha256'],'candidateVendorSha256':fixed[0]['vendorSha256'],
 'baselineColdMaps':len(base),'candidateMatchingColdMaps':len(control),
 'heldOrFailed':[{k:d[k] for k in ('type','layout','arm')}|
  {'railBeforeSlowResponse':'rail' in d['before'],'ordinaryBeforeSlowResponse':'ordinary' in d['before']}
  for d in base if d['arm']!='plain'],
 'generation':[{ 'case':a['arm'],'stock':a['phaseChecks'],'candidate':b['phaseChecks'],
  'stockAfterPanReturn':a['afterFarReturn'],'candidateAfterPanReturn':b['afterFarReturn']} for a,b in zip(stale,fixed)]}
Path('result.json').write_text(json.dumps(summary,indent=2)+'\n')
print('46 loopback map runs verified: 40 cold controls and 6 generation cases')
