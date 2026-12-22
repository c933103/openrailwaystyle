import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {verifyServed} from './served-readback.mjs';
const base='/tmp/atlas-split1040/staging/A';
const current=JSON.parse(await readFile('/tmp/atlas-retention1440/receipt-A.json'));
const previous=JSON.parse(await readFile('/tmp/atlas-retention1440/receipt-B-split.json'));
const exclusive=previous.files.find(x=>x.decodedSHA256&&!current.files.some(y=>y.path===x.path));assert(exclusive);
const index=current.files.find(x=>x.path.startsWith('indexes/'));assert(index);
let failure='',decode=false,requests=0;
const server=createServer(async(req,res)=>{
  requests++;const path=new URL(req.url,'http://localhost').pathname.slice(1);
  if(path.includes('..'))return res.writeHead(400).end();
  if(failure==='missing previous'&&path===exclusive.path)return res.writeHead(404).end();
  if(failure==='redirect previous'&&path===exclusive.path)return res.writeHead(302,{location:'/manifest.json'}).end();
  try {
    let b=await readFile(join(base,path));
    if(failure==='stale manifest'&&path==='manifest.json')b=await readFile('/tmp/atlas-split1040/staging/B/manifest.json');
    if(failure==='wrong index'&&path===index.path)b=Buffer.from('{}');
    if(failure==='wrong previous'&&path===exclusive.path)b=Buffer.from('invalid payload');
    if(failure==='same decoded, wrong encoding'&&path===exclusive.path){b=Buffer.from(b);b[4]^=1;}
    const headers={'content-type':'application/octet-stream','content-length':b.length,'cache-control':'no-store'};
    if(decode&&path.endsWith('.gz'))headers['content-encoding']='gzip';
    res.writeHead(200,headers).end(b);
  }catch{res.writeHead(404).end();}
});
await new Promise((resolve,reject)=>server.listen(0,'127.0.0.1',resolve).once('error',reject));const root=new URL('http://127.0.0.1:'+server.address().port+'/');
try{
 const exact=await verifyServed(root,{current,previous});assert.equal(exact.decodedTransport,0);
 decode=true;const decoded=await verifyServed(root,{current,previous});assert(decoded.decodedTransport>0);
 assert.equal(exact.verifiedPaths,decoded.verifiedPaths);decode=false;
 const rejections=[];
 for(const kind of ['missing previous','redirect previous','stale manifest','wrong index','wrong previous','same decoded, wrong encoding']){
  failure=kind;await assert.rejects(verifyServed(root,{current,previous}));rejections.push(kind);
 }
 const result={fixture:true,exact,decoded,rejections,requests};await writeFile('/tmp/atlas-retention1440/readback-results.json',JSON.stringify(result,null,2));console.log(result);
}finally{server.closeAllConnections();server.close();}
