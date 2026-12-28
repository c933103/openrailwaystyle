import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {launchBrowser} from './browser.mjs';
import {terrariumFixturePng} from './bathymetry-browser-fixture.mjs';
const out=new URL('../evidence/webkit-loopback-blob-routing/', import.meta.url);
await mkdir(out,{recursive:true});
const hash=b=>createHash('sha256').update(b).digest('hex');
const pngs=Array.from({length:4},(_,i)=>terrariumFixturePng(x=>-1200+i*20+Math.min(x,256-x)*23));
const tagged=Buffer.from(JSON.stringify({tilejson:'3.0.0',minzoom:0,maxzoom:16,tiles:['https://fixture.invalid/{z}/{x}/{y}'],atlasFixtureWireMarker:'atlas-test-only-external-tag-0740'}));
const paths=[];
const workerCode=`
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
const reader=b=>new Promise((resolve,reject)=>{let r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsArrayBuffer(b)});
const describe=async b=>({sha:await digest(b),length:b.byteLength,prefix:Array.from(new Uint8Array(b).slice(0,32))});
self.onmessage=async ({data:{url,method}})=>{
  const row={url,method,reads:{}};
  try{
    const response=await fetch(url);row.status=response.status;row.header=response.headers.get('x-atlas-sha256');
    if(method==='direct'){row.direct=await describe(await response.arrayBuffer());}
    else{
      let blob;
      if(method==='byte-backed'){const wire=await response.arrayBuffer();row.direct=await describe(wire);blob=new Blob([wire],{type:'image/png'});}
      else blob=await response.blob();
      row.blobSize=blob.size;
      try{const b=await createImageBitmap(blob,{colorSpaceConversion:'none',premultiplyAlpha:'none'});row.bitmap=[b.width,b.height];b.close();}catch(e){row.bitmapError=String(e);}
      for(const [name,fn] of Object.entries({'blob-arraybuffer':()=>blob.arrayBuffer(),'filereader':()=>reader(blob),'response-arraybuffer':()=>new Response(blob).arrayBuffer()})){
        try{row.reads[name]=await describe(await fn());}catch(e){row.reads[name]={error:String(e)};}
      }
    }
  }catch(e){row.error=String(e);}
  self.postMessage(row);
};
`;
const server=createServer((req,res)=>{
  const u=new URL(req.url,'http://127.0.0.1');paths.push({url:u.pathname+u.search,at:Date.now()});
  const base={'cache-control':'no-store','content-security-policy':"default-src 'self'; connect-src 'self' https://fixture.invalid; worker-src 'self'; script-src 'self' 'unsafe-inline';"};
  if(u.pathname==='/'){res.writeHead(200,{...base,'content-type':'text/html'}).end('<!doctype html><title>Native blob routing discriminator</title>');return;}
  if(u.pathname==='/worker.js'){res.writeHead(200,{...base,'content-type':'text/javascript'}).end(workerCode);return;}
  if(u.pathname==='/metadata.json'){res.writeHead(200,{...base,'content-type':'application/json','content-length':tagged.length,'x-atlas-sha256':hash(tagged)}).end(tagged);return;}
  const m=/^\/dem\/(\d)\.png$/.exec(u.pathname);if(m){const p=pngs[Number(m[1])];res.writeHead(200,{...base,'content-type':'image/png','content-length':p.length,'x-atlas-sha256':hash(p)});setTimeout(()=>res.end(p),35);return;}
  res.writeHead(404,base).end();
}).listen(0,'127.0.0.1');
await new Promise(r=>server.once('listening',r));
const base='http://127.0.0.1:'+server.address().port;
const modes=['native','registered-unused','continue','local-fulfill','external-fulfill','local-abort'];
const browser=await launchBrowser({engine:process.env.ENGINE??'webkit',executablePath:process.env.BROWSER_PATH});
const summary={engine:process.env.ENGINE??'webkit',expected:pngs.map(b=>({sha:hash(b),length:b.length})),metadata:{sha:hash(tagged),length:tagged.length,body:tagged.toString()},modes:{}};
try{
 for(const mode of modes){
  const ctx=await browser.newContext();const intercepted=[],external=[],start=paths.length;
  ctx.on('response',r=>{if(!r.url().startsWith(base))external.push({url:r.url(),status:r.status()})});
  if(mode==='registered-unused')await ctx.route('**/not-requested',r=>{intercepted.push('unexpected');return r.abort()});
  if(mode==='continue')await ctx.route('**/metadata.json?*',r=>{intercepted.push('continue');return r.continue()});
  if(mode==='local-fulfill'||mode==='external-fulfill'){
    const pattern=mode==='local-fulfill'?'**/metadata.json?*':'https://fixture.invalid/metadata.json?*';
    await ctx.route(pattern,r=>{intercepted.push(mode);return r.fulfill({status:200,headers:{'content-type':'application/json','access-control-allow-origin':'*','x-atlas-sha256':hash(tagged)},body:tagged})});
  }
  if(mode==='local-abort')await ctx.route('**/metadata.json?*',r=>{intercepted.push(mode);return r.abort('blockedbyclient')});
  try{
   const page=await ctx.newPage();await page.goto(base+'/');
   const data=await page.evaluate(async ({mode})=>{
    const results=[],metadata=[];
    for(let i=0;i<12;i++){
      const w=new Worker('/worker.js');
      try{
        const method=['response-blob','byte-backed','direct'][i%3],url='/dem/'+(i%4)+'.png?round='+i;
        const task=new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('worker timeout')),12000);w.onmessage=e=>{clearTimeout(t);resolve(e.data)};w.onerror=e=>{clearTimeout(t);reject(Error(e.message))};w.postMessage({url,method})});
        const meta=(async()=>{try{const url=(mode==='external-fulfill'?'https://fixture.invalid':'')+'/metadata.json?round='+i;let r=await fetch(url);return {sha:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await r.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join(''),status:r.status};}catch(e){return {error:String(e)}}})();
        const [row,companion]=await Promise.all([task,meta]);results.push(row);metadata.push(companion);
      } finally{w.terminate();}
    }
    return {results,metadata};
   },{mode});
   const rows=data.results.map((r,i)=>{
     const e=summary.expected[i%4];
     const qualified=r.header===e.sha&&r.status===200 && (r.method==='direct'?r.direct?.sha===e.sha&&r.direct?.length===e.length:r.bitmap?.[0]===256&&r.bitmap?.[1]===256&&Object.keys(r.reads).length===3&&Object.values(r.reads).every(q=>q.sha===e.sha&&q.length===e.length));
     return {...r,expected:e,qualified};
   });
   const metaOkay=data.metadata.length===12&&data.metadata.every(m=>mode==='local-abort'?Boolean(m.error):m.sha===summary.metadata.sha&&m.status===200);
   const count=mode==='native'||mode==='registered-unused'?0:12;
   summary.modes[mode]={rows,metadata:data.metadata,intercepted,external,wireRequests:paths.slice(start),qualified:rows.filter(r=>r.qualified).length};
   console.log(mode,summary.modes[mode].qualified,'/12',JSON.stringify(external));
   await writeFile(new URL('results.json',out),JSON.stringify(summary,null,2));
   assert.equal(intercepted.length,count,mode+' interception count');
   assert.ok(metaOkay,mode+' metadata path verified');
   // Browser-internal/data/blob pseudo-responses are retained but their
   // non-network schemes are not external HTTP traffic. Unknown schemes fail.
   const nonNetwork=r=>/^(?:data:|blob:|about:blank$)/.test(r.url);
   assert.ok(external.every(r=>nonNetwork(r)||(mode==='external-fulfill'&&r.url.startsWith('https://fixture.invalid/'))),mode+' unexpected response '+JSON.stringify(external));
  }finally{await ctx.close()}
 }
 assert.equal(summary.modes.native.qualified,12,'clean ordinary native wire must pass');
 // An observed routed-mode mismatch is a recorded discriminator, not native product acceptance.
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r))}
