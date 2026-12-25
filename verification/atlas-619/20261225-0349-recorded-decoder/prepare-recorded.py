"""Restore only hash-verified tiles at the immutable existing generation."""
import gzip,hashlib,json,pathlib,re,subprocess,sys
out=pathlib.Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=True)
src=pathlib.Path(sys.argv[2])
sha='9de119182dfdb8131f93fa9e7c6da71347066fbb'
generation='generations/b0bbe9ea2e5243c366465d72/'
def blob(p):return subprocess.check_output(['git','show',sha+':'+generation+p])
def digest(b):return hashlib.sha256(b).hexdigest()
raw=blob('index.json'); assert digest(raw)=='4b49aeb763808b100cbafa3e08584ab1475b2a0332f82a527eff9d64353f97d4'
index={x['key']:x for x in json.loads(raw)['tiles']}
plans=[]
for name,n in [('healthy',363),('failure',321)]:
 p=src/f'workload-{name}.json'; data=json.loads(p.read_text());assert len(data)==n
 assert all(x['offsetMs']>=0 for x in data) and data==sorted(data,key=lambda x:x['offsetMs'])
 assert all(re.fullmatch(r'[0-6]/[0-9]+/[0-9]+',x['key']) and x['key'] in index and x['sha256']==index[x['key']]['sha256'] and x['compressedBytes']==index[x['key']]['bytes'] for x in data)
 (out/p.name).write_bytes(p.read_bytes());plans.append(data)
keys={x['key'] for x in plans[0]};assert len(keys)==170 and keys=={x['key'] for x in plans[1]}
entries=[]
for k in sorted(keys):
 r=blob(k+'.pbf.gz'); assert len(r)==index[k]['bytes'] and digest(r)==index[k]['sha256']
 d=gzip.decompress(r);assert 0<len(d)<=8*1024**2
 target=out/(k+'.pbf.gz');target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(r)
 entries.append(dict(index[k],decodedBytes=len(d),decodedSha256=digest(d)))
# Every logged successful job must match the independently decoded output length.
bykey={e['key']:e for e in entries}
assert all(x['observedDecodedBytes']==bykey[x['key']]['decodedBytes'] for plan in plans for x in plan if x['originalTerminal']=='decode-end')
(out/'tiles.json').write_text(json.dumps(entries,indent=2)+'\n')
print('Verified',len(entries),'unique tiles, compressed bytes',sum(t['bytes'] for t in entries))
