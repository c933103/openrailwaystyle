import collections,json,sys
from pathlib import Path
p=Path(sys.argv[1] if len(sys.argv)>1 else 'evidence')
rows=[]
files=sorted(p.glob('*strict.json'))+sorted(p.glob('neighbor-*/*strict.json'))
assert len(files)==16,(len(files),files)
for f in files:
 x=json.loads(f.read_text());r=x['records'][0];q=r['transitions'];frames=r['pixelFrames']
 assert not x['errors'] and r['releaseAt'] is not None and q and frames
 name=f.relative_to(p).as_posix();atomic='-atomic-' in name;owner='ownership-' in name;gate=r['gateMode']
 assert q[-1]['sources']==(['stationMed'] if gate=='fail' else ['stationMajor']) if owner else ('stationMed' in q[-1]['sources'])
 if gate=='fail':
  assert not any('stationMajor' in v['sources'] for v in q)
  assert len({v['path'] for v in x['providerRequests'] if v.get('targetGate') and v.get('status')==503})==5
 else:assert any('stationMajor' in v['sources'] and v['release'] for v in q)
 assert any('stationMed' in v['sources'] and not v['release'] for v in q)
 firstq=next(i for i,v in enumerate(q) if 'stationMed' in v['sources'])
 assert not any(not v['sources'] for v in q[firstq:])
 first=next(i for i,v in enumerate(frames) if v['bottom']>=500)
 painted=frames[first:]
 row={'file':name,'querySamples':len(q),'pixelSamples':len(frames),'afterFirstPaint':len(painted),'minBottomStrong':min(v['bottom'] for v in painted),'maxTopStrong':max(v['top'] for v in painted),'settled':q[-1]['sources'],'opacityTransferCount':len(x.get('transfers',[]))}
 if owner: assert row['maxTopStrong']==0
 if atomic: assert row['minBottomStrong']>=900
 rows.append(row)
old_neighbor=[r for r in rows if r['file'].startswith('neighbor-') and '-atomic-' not in r['file']]
new_neighbor=[r for r in rows if r['file'].startswith('neighbor-') and '-atomic-' in r['file']]
assert len(old_neighbor)==len(new_neighbor)==5
assert min(x['minBottomStrong'] for x in old_neighbor)==60
assert all(x['minBottomStrong']>=945 for x in new_neighbor)
commit=json.loads((p/'atomic-commit-tests.json').read_text());assert len(commit['cases'])==11
print(json.dumps({'cases':rows,'oldNeighborDipCount':sum(x['minBottomStrong']<900 for x in old_neighbor),'newNeighborDipCount':sum(x['minBottomStrong']<900 for x in new_neighbor),'commitTestCount':len(commit['cases'])},indent=2))
