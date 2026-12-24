import zipfile,json,hashlib
from pathlib import Path
expected={
 '17802399643.zip':(313967,'9c081f985a964b8511efc5b7ff32c8262ca8f6f0c34534765e41d5124998a972'),
 '17802293925.zip':(69804,'c438c1de199a18104d9de408816df6aadb97d8666729b313b9e051702b2c7798'),
 '17803747665.zip':(254431,'91ebd71bcfd8012b8e6f3f07dfe988b663439a22558be413b059f6ef677d99bb'),
 '../atlas-2140-mac/17800666627.zip':(89936,'0c332db6cc82ec9aca3461a72c12f8ec50b356d76755632e6a5fe8f0aaa84bb9')}
out={'artifacts':{}}
for name,(size,sha) in expected.items():
 p=Path(name);assert p.stat().st_size==size and hashlib.sha256(p.read_bytes()).hexdigest()==sha
 with zipfile.ZipFile(p) as z:
  assert z.testzip() is None; d={'size':size,'sha256':sha,'CRC':len(z.namelist())}
  k=next((n for n in z.namelist() if n.endswith('mainline-reference.json')),None)
  if k:
   q=json.loads(z.read(k));assert q['providerRequests']==0 and len(q['samples'])==840 and len(q['appSamples'])==18
   d.update(scope=q['scope'],generation=q['generation'],timing=q['timing'],assetRequests=q['assetRequests'],requestBytes=q['requestBytes'],profiles=q['profiles'])
  out['artifacts'][p.name]=d
a=zipfile.ZipFile('../atlas-2140-mac/17800666627.zip');b=zipfile.ZipFile('17803747665.zip')
fail=json.loads(a.read('browser-review/mainline-failure.json'))
ma=json.loads(a.read('mainline-output/manifest.json'));mb=json.loads(b.read('mainline-output/manifest.json'))
same=['generation','dataInputSha256','indexSha256','normalizedWaysSha256','membershipSha256','coverageAuditSha256']
assert all(ma[k]==mb[k] for k in same)
out['provenance']={'same':{k:ma[k] for k in same},'inputSha256':[ma['inputSha256'],mb['inputSha256']],'acceptanceSha256':[ma['rendererAcceptance']['sha256'],mb['rendererAcceptance']['sha256']]}
x=[json.loads(l) for l in a.read('browser-review/diagnostic-replay/prefix/completed-cases.ndjson').splitlines()]
y=[c for c in json.loads(b.read('browser-review/mainline-reference.json'))['samples'] if c['profile']=='safari']
key=lambda c:(c['profile'],c['projection'],c['name'],c['zoom'])
e={key(c):c for c in y};assert len(e)==len(y)==280
pairs=[(c,e[key(c)]) for c in x]
counts={k:sum(t[k]==u[k] for t,u in pairs) for k in ('ids','painted','cameraZoom')}
assert len(pairs)==221 and set(counts.values())=={221}
former=e[key(fail)];assert set(former['ids'])==set(fail['expected'])
out['comparison']={'prefixCount':len(pairs),'exactCounts':counts,'formerFailureNow':former,'previousFailure':'source readiness deadline exceeded 35000ms'}
out['arm']=json.loads(Path('arm-job.json').read_text())['jobs'][0]
out['live']={'indexSha256':hashlib.sha256(Path('live-index.html').read_bytes()).hexdigest(),'main':json.loads(Path('main-ref.json').read_text())['object']['sha']}
Path('summary.json').write_text(json.dumps(out,indent=2)+'\n')
print('all archive CRC/SHA, same data identities, 221 exact case comparisons, 16 formerly missing IDs now passed')
