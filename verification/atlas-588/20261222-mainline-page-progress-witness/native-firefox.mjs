import {firefox} from '/opt/codex/cua_node/lib/node_modules/playwright/index.mjs';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {installMainlinePageWitness} from './candidate/scripts/mainline-page-witness.mjs';
import {mainlineRunnerWitness} from './candidate/scripts/mainline-runner-witness.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex'),gen='a'.repeat(24),raw=Buffer.from([26,0]),gz=gzipSync(raw);
const index=JSON.stringify({schema:1,complete:true,generation:gen,tiles:['0/0/0','1/0/0'].map(key=>({key,bytes:gz.length,sha256:hash(gz)}))});
const manifest=JSON.stringify({schema:1,complete:true,generation:gen,minzoom:0,maxzoom:6,wayCount:1,license:'ODbL-1.0',oldestSource:'2026-10-09T20:00:00Z',newestSource:'2026-10-09T20:00:00Z',sources:Array(8).fill({source:'synthetic'}),indexSha256:hash(index)});
const config={manifest,index,gz:[...gz],gen};
const server=createServer(async(req,res)=>{
 const p=req.url;if(p==='/' )return res.writeHead(200,{'content-type':'text/html'}).end('<html><body>Local fixture</body></html>');
 const m=/^\/(base|candidate)\.mjs$/.exec(p);
 if(m)return res.writeHead(200,{'content-type':'text/javascript'}).end(await readFile('/tmp/atlas1940/demand/'+m[1]+'/styles/mainline-reference.mjs'));
 res.writeHead(404).end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port+'/';
let browser;
try{
 browser=await firefox.launch({executablePath:'/workspace/scratch/bbca2890f602/atlas-firefox-test/browsers/firefox-1497/firefox/firefox',headless:true,firefoxUserPrefs:{'webgl.disabled':true}});
 console.log('browser launched',browser.version());const ctx=await browser.newContext({serviceWorkers:'block'}),results={browser:browser.version(),arms:[]};
 for(const arm of ['base','candidate']){
  const page=await ctx.newPage(),witness=mainlineRunnerWitness({base,profile:'firefox-'+arm});
  witness.observe({page,browser}); page.on('console',m=>console.log(arm,m.text()));page.on('pageerror',e=>console.error(arm,'pageerror',e));
  await page.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort());
  console.log(arm,'goto');await page.goto(base);await page.evaluate(installMainlinePageWitness);
  console.log(arm,'eval');const r=await page.evaluate(async({arm,config})=>{
   const {createReferenceReader,decompressReference}=await import('/'+arm+'.mjs');
   const trace=window.mainlinePageWitness,delay=ms=>new Promise(r=>setTimeout(r,ms));
   const make=()=>{
    let releaseManifest,releaseTile,enteredManifest,enteredDecode;
    const manifestHold=new Promise(resolve=>releaseManifest=resolve),decodeHold=new Promise(resolve=>releaseTile=resolve);
    const seenManifest=new Promise(resolve=>enteredManifest=resolve),seenDecode=new Promise(resolve=>enteredDecode=resolve);
    const calls=[];
    const reader=createReferenceReader({root:new URL('/data/mainline-reference/',location.href),fetcher:async url=>{
     const key=url.pathname.split('/data/mainline-reference/')[1];calls.push(key);
     if(key==='manifest.json'){enteredManifest();await manifestHold;return new Response(config.manifest)}
     if(key.endsWith('index.json'))return new Response(config.index);
     return new Response(Uint8Array.from(config.gz));
    },decompress:(bytes,max)=>trace.decode(bytes,async()=>{enteredDecode();await decodeHold;return decompressReference(bytes,max)})});
    return {calls,read:(key,signal)=>trace.tile(key,()=>reader.tile(key,signal)),releaseManifest,releaseTile,seenManifest,seenDecode};
   };
   const classify=(p,reason)=>p.then(()=> 'fulfilled',e=>e===reason?'abort':'error');
   const reason='retired-camera',a=new AbortController(),f=make(),old=classify(f.read('1/0/0',a.signal),reason),retained=f.read('0/0/0');
   await f.seenManifest;console.log('manifest entered');a.abort(reason);
   const beforeMetadata=await Promise.race([old,delay(100).then(()=> 'held')]);
   f.releaseManifest();console.log('metadata released');await f.seenDecode;f.releaseTile();await Promise.all([old,retained]);
   const afterMetadata=f.calls.filter(x=>x.endsWith('/1/0/0.pbf.gz')).length;
   const b=new AbortController(),g=make(),old2=classify(g.read('1/0/0',b.signal),reason),retained2=g.read('1/0/0');
   await g.seenManifest;console.log('manifest 2');g.releaseManifest();await g.seenDecode;b.abort(reason);
   const beforeDecode=await Promise.race([old2,delay(100).then(()=> 'held')]);
   const successor=g.read('1/0/0');g.releaseTile();const [,r2,r3]=await Promise.all([old2,retained2,successor]);
   return {beforeMetadata,afterMetadata,beforeDecode,physical:g.calls.filter(x=>x.endsWith('.pbf.gz')).length,retained:[...new Uint8Array(r2)],successor:[...new Uint8Array(r3)]};
  },{arm,config});
  const progress=witness.snapshot().pageProgress;
  assert.ok(progress&&progress.events.some(x=>x.kind==='decode-end'),'actual Playwright Firefox console telemetry');
  assert.equal(progress.pending.length,0);assert.equal(r.physical,1);assert.deepEqual(r.retained,[26,0]);assert.deepEqual(r.successor,[26,0]);
  results.arms.push({arm,...r,pageEvents:progress.events.length,pending:progress.pending.length});
  await page.close();
 }
 assert.equal(results.arms[0].beforeMetadata,'held');assert.equal(results.arms[0].afterMetadata,1);assert.equal(results.arms[0].beforeDecode,'held');
 assert.equal(results.arms[1].beforeMetadata,'abort');assert.equal(results.arms[1].afterMetadata,0);assert.equal(results.arms[1].beforeDecode,'abort');
 console.log(JSON.stringify(results,null,2));await writeFile('/tmp/atlas1940/native-firefox-results.json',JSON.stringify(results,null,2)+'\n');
}catch(e){console.error(e);process.exitCode=1}finally{if(browser)await browser.close();server.close()}
