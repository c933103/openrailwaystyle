#!/usr/bin/env python3
"""Verify exact hosted Atlas diagnostic response/byte-backed comparisons."""
import sys,glob,zipfile,json,hashlib
from pathlib import Path
digests={
18035022671:'93f8bcc63e897b7287e1904e23d47ad45cf5e3fcde97837ef2a11d15fdab6a06',
18034967070:'797092269f34f1b2780c09ca26c7521ec7e358f8b7dd498c852c48c8d4d7a723',
18034153139:'ee6f509ca79121bb3ed6130889222a9018844b54e60f074ecd3bb5ca43132c43',
18033159999:'aa5b5cb3d517a47a46b84e1d5cc60bb2f95f0e2d28fe55525420704f7aa6e6a9',
18034981815:'e12eeffad1faf867fc6b2fb0fdae39cfe90d2d973f9d0da14fc9f94cf17f624f'}
png='36c5df5c75f6eac6b2ea43a3640dfc5d7dc93fdc40b2a8c0f04cab5a9899f871'
tag='86b13f77b2e413e67cfe3bc795b529077daa47b5cf27a8b548c4524958e10e9c'
def sha(b):return hashlib.sha256(b).hexdigest()
out={}
for aid,h in digests.items():
 p=Path(sys.argv[1])/f'atlas-{aid}.zip';assert sha(p.read_bytes())==h
 with zipfile.ZipFile(p) as z:
  d=json.loads(z.read('native-relief-results.json'))
  rows={}
  for k,v in d.items():
   q=v['diagnostic'];raw=[b for b in q['probe']['bitmaps'] if b.get('origin')]
   assert raw and all(b['origin']['serverHash']==png and int(b['origin']['serverLength'])==2129 for b in raw)
   expected_sha=tag if aid==18034153139 else png
   expected_len=154 if aid==18034153139 else 2129
   for b in raw:
    assert bool(b['error'])==(aid==18034153139)
    assert len(b['methods'])==3
    for value in b['methods'].values():
     assert value['sha256']==expected_sha and value['length']==expected_len
     if value.get('bytes') is not None:assert sha(bytes(value['bytes']))==expected_sha
   assert q['capabilities']['numeric']['differences']==0
   assert v['after']['rail']==1080
   if aid in (18035022671,18034967070,18034981815):assert v['externalResponses']==[]
   rows[k]={'rawBitmapAttempts':len(raw),'rawErrors':sum(bool(b['error']) for b in raw),'contourPixels':v['after']['contour'],'railPixels':v['after']['rail'],'frameSha256':v['after']['sha256'],'rawReadSha256':expected_sha,'rawReadLength':expected_len,'numericMismatch':q['capabilities']['numeric']['differences']}
  out[str(aid)]={'archiveSha256':h,'cases':rows}
assert out[str(18035022671)]['cases']==out[str(18034967070)]['cases']
assert sum(x['rawErrors'] for x in out[str(18034153139)]['cases'].values())==163
assert len(out[str(18034981815)]['cases'])==4
assert len(out[str(18033159999)]['cases'])==2
print(json.dumps(out,indent=2))
