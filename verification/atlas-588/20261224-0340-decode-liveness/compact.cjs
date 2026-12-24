const fs=require('node:fs'),zlib=require('node:zlib'),crypto=require('node:crypto');
const name=process.argv[2],mode=process.argv[3]||'encode';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const fields=['first','south','away','back'];
if(mode==='encode'){
 const raw=fs.readFileSync(name),data=JSON.parse(raw);
 const ids=[...new Set(data.results.flatMap(r=>fields.flatMap(k=>r[k]?.ids||[])))].sort();
 const dictionary=new Map(ids.map((v,i)=>[v,i]));
 for(const r of data.results)for(const k of fields)if(r[k]?.ids){
  const bits=Buffer.alloc(Math.ceil(ids.length/8));
  for(const id of r[k].ids){let i=dictionary.get(id);bits[i>>3]|=1<<(i&7)}
  r[k].ids=bits.toString('base64');
 }
 let packet={sha256:sha(raw),bytes:raw.length,ids,data};
 fs.writeFileSync(name+'.compact.gz',zlib.gzipSync(JSON.stringify(packet),{level:9}));
}else{
 const packet=JSON.parse(zlib.gunzipSync(fs.readFileSync(name)));
 const data=packet.data;
 for(const r of data.results)for(const k of fields)if(typeof r[k]?.ids==='string'){
  const bits=Buffer.from(r[k].ids,'base64');r[k].ids=packet.ids.filter((_,i)=>bits[i>>3]&(1<<(i&7)));
 }
 const raw=Buffer.from(JSON.stringify(data,null,2)+'\n');
 if(sha(raw)!==packet.sha256||raw.length!==packet.bytes)throw Error('restored bytes differ');
 process.stdout.write(raw);
}
