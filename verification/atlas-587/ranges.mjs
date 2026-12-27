// From the product root, run this file with Node. Hosted inputs are synthetic.
// --local checks the immutable Tokyo ranges with Node, without browser CORS.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const local=process.argv.includes('--local');
const source=resolve('styles/rail-pilot.mjs');
const folder=local?'pilot-data/tokyo':'tests/fixtures/rail-pilot';
const pointer=JSON.parse(await readFile(folder+'/current.json'));
const manifest=JSON.parse(await readFile(folder+'/'+pointer.current));
if(!local)assert.equal(manifest.source.kind,'synthetic');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const files=new Map(),checks=[];
for(const [group,a] of Object.entries(manifest.archives)){
 const bytes=await readFile(folder+'/'+a.file);
 assert.equal(bytes.length,a.bytes);assert.equal(digest(bytes),a.sha256);
 files.set(a.file,bytes);
 for(const [offset,length] of [[0,127],[Math.floor(a.bytes/2),512]]){
  checks.push({group,file:a.file,bytes:a.bytes,offset,length,sha:digest(bytes.subarray(offset,offset+length))});
 }
}
assert.equal(checks.length,4);
const reader=await readFile(source);
const serve=async handler=>{
 const server=createServer(handler);
 await new Promise(done=>server.listen(0,'127.0.0.1',done));
 return {root:'http://127.0.0.1:'+server.address().port,close(){server.close();server.closeAllConnections()}};
};
const app=await serve((req,res)=>{
 if(req.url==='/reader.mjs'){res.setHeader('Content-Type','text/javascript');res.end(reader)}
 else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Local archive reader</title>')}
});
const data=await serve((req,res)=>{
 const [,mode,name]=req.url.split('/'),bytes=files.get(name);
 res.setHeader('Access-Control-Allow-Origin',app.root);
 res.setHeader('Cache-Control','no-store');
 const range=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');
 if(!bytes||!range){res.writeHead(400);return res.end()}
 const [,start,end]=range.map(Number);
 if(mode!=='hidden')res.setHeader('Access-Control-Expose-Headers','Content-Range');
 if(mode==='redirect'){res.writeHead(302,{Location:'/good/'+name});return res.end()}
 const body=bytes.subarray(start,end+1);
 res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+(bytes.length+Number(mode==='wrong')));
 res.setHeader('Content-Length',body.length);
 res.writeHead(mode==='ignored'?200:206);
 res.end(body);
});
try{
 const probe=async({url,root,checks,local})=>{
  const {archiveSource}=await import(url);
  let passed=0,rejected=0;
  for(const c of checks){
   for(const mode of ['good','wrong','ignored','redirect',...(local?[]:['hidden'])]){
    const target=new URL('/'+mode+'/'+c.file,root);
    const archive=archiveSource(target,c.bytes,fetch);
    let result;
    try{result=await archive.getBytes(c.offset,c.length)}
    catch(error){
     if(mode==='good'||(mode!=='redirect'&&!error.message.includes('Atlas archive unavailable')))throw error;
     rejected++;continue;
    }
    if(mode!=='good')throw Error('Accepted '+mode);
    const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',result.data)),b=>b.toString(16).padStart(2,'0')).join('');
    if(actual!==c.sha)throw Error('Range mismatch '+c.group);
    passed++;
   }
  }
  return {passed,rejected};
 };
 const args={url:local?pathToFileURL(source).href:'/reader.mjs',root:data.root,checks,local};
 if(local){
  const result=await probe(args);assert.deepEqual(result,{passed:4,rejected:12});console.log('Node',result);
 }else{
  const {chromium,firefox}=await import('playwright');
  for(const engine of [chromium,firefox]){
   const browser=await engine.launch();
   try{
    const page=await browser.newPage();
    await page.goto(app.root);
    const result=await page.evaluate(probe,args);
    assert.deepEqual(result,{passed:4,rejected:16});
    console.log(engine.name(),browser.version(),result);
   }finally{await browser.close()}
  }
 }
}finally{data.close();app.close()}
