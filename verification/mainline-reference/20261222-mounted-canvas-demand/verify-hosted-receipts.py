#!/usr/bin/env python3
"""Verify two hosted, exact-head diagnostic archives and compare matched observations."""
import hashlib,json,statistics,zipfile,pathlib,sys
root=pathlib.Path(sys.argv[1])
arms=[
 ('662','hosted.zip','40e299ee2289baca784fbefe7304231abe7d90ff2c60466e5ea5fc2636f92933','8b6407774c4d0e494175a16965bdf4282026a2fa','898c1c147ae666d7d432e5d74768d42431557bf9'),
 ('663','hosted663.zip','56b2feeacdc9ce3864e6728d0a87deb8cfd4ae77f2873ad4362d99ee3e56d452','14587723d550d50baea1871b077d35a1645c7a92','2a6b3925d47f3cc3656d177a6209a58c4b3813ff'),
]
sha=lambda b:hashlib.sha256(b).hexdigest()
git=lambda b:hashlib.sha1(f'blob {len(b)}\0'.encode()+b).hexdigest()
key=lambda x:(x['profile'],x['projection'],x['name'],x['zoom'])
sets=[];report={'arms':[]}
for arm,p,digest,manifest_blob,receipt_blob in arms:
 data=(root/p).read_bytes();assert sha(data)==digest
 with zipfile.ZipFile(root/p) as z:
  manifest=z.read('mainline-output/manifest.json')
  review=z.read('browser-review/mainline-reference.json')
  assert git(manifest)==manifest_blob and git(review)==receipt_blob
  m=json.loads(manifest);r=json.loads(review);p=json.loads(z.read('browser-review/mainline-preview-http.json'))
  assert m['rendererAcceptance']['sha256']==sha(review) and m['rendererAcceptance']['complete']
  assert m['rendererAcceptance']['inputSha256']==m['inputSha256']
  assert m['generation']==r['generation']=='b0bbe9ea2e5243c366465d72'
  assert len(r['samples'])==840 and len(r['appSamples'])==18 and r['providerRequests']==0 and not p['pending']
  assert all(x['ids'] and x['painted']>0 and abs(x['cameraZoom']-x['zoom'])<.001 for x in r['samples'])
  assert all(x['ids'] and not x['unstableDrops'] and x['loadingFrames']==0 for x in r['appSamples'])
  photos={n:sha(z.read(n)) for n in z.namelist() if n.endswith('.png')}
  samples={key(x):x for x in r['samples']};assert len(samples)==840
  per=[]
  for profile in r['profiles']:
   lat=sorted(x['latencyMs'] for x in r['samples'] if x['profile']==profile['name'])
   assert len(lat)==280
   per.append({**profile,'latency_median_ms':statistics.median(lat),'nearest_rank_p95_ms':lat[265],'max_ms':max(lat)})
  report['arms'].append({'pr':arm,'generation':m['generation'],'data_input_sha':m['dataInputSha256'],'manifest_blob':manifest_blob,'receipt_blob':receipt_blob,'receipt_sha256':sha(review),'request_bytes':r['requestBytes'],'asset_requests':r['assetRequests'],'timing':r['timing'],'profiles':per,'photos':photos,'paris_safari_z6':samples['safari','mercator','France–Paris',6]['latencyMs'],'app_samples':len(r['appSamples'])})
  sets.append((samples,photos,m))
a,b=sets
assert a[0].keys()==b[0].keys()
assert a[2]['dataInputSha256']==b[2]['dataInputSha256']
assert a[1]==b[1]
for k,v in a[0].items():
 for f in ('ids','painted','cameraZoom'): assert v[f]==b[0][k][f],(k,f)
report['matched_samples']=len(a[0]);report['identical_chain_ids_painted_pixels_camera']=len(a[0]);report['identical_screenshots']=len(a[1])
report['limits']='Distinct preview branches and hosted workers; timing is observational, not paired causal attribution. No new production deployment or reproduction of prior Safari freeze.'
print(json.dumps(report,indent=2))
