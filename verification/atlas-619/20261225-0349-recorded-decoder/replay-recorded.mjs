import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=dirname(fileURLToPath(import.meta.url));
const [engine,arm,output,workload]=process.argv.slice(2);
if(!['webkit','chromium','firefox'].includes(engine)||!['pooled','direct','fresh','abort-replace'].includes(arm)||!output)throw Error('usage engine arm output');
const pw=await import(process.env.ATLAS_PLAYWRIGHT_MODULE||'playwright');
const entries=JSON.parse(await readFile(join(root,'tiles.json'),'utf8'));
const program=JSON.parse(await readFile(join(root,'workload-'+workload+'.json'),'utf8'));
if(!['healthy','failure'].includes(workload)||program.length!==(workload==='healthy'?363:321)||entries.length!==new Set(program.map(x=>x.key)).size)throw Error('fixture scope');
const files=new Map();
for(const t of entries){
 const bytes=await readFile(join(root,t.key+'.pbf.gz'));
 if(bytes.length!==t.bytes||createHash('sha256').update(bytes).digest('hex')!==t.sha256)throw Error('tile mismatch '+t.key);
 files.set('/'+t.key+'.pbf.gz',[bytes,'application/octet-stream']);
}
for(const n of ['reference-decode.mjs','reference-decode-worker.mjs','reference-decode-pool.mjs']){
 const raw=await readFile(join(root,'styles',n)); files.set('/styles/'+n,[raw,'application/javascript']);
}
files.set('/',[Buffer.from('<!doctype html><meta charset=utf-8><title>Local decoder isolation</title>'),'text/html']);
const server=createServer((req,res)=>{const path=new URL(req.url,'http://127.0.0.1').pathname,f=files.get(path);if(!f){res.writeHead(404);res.end();return;}res.writeHead(200,{'Content-Type':f[1],'Content-Length':f[0].length,'Cache-Control':'no-store'});res.end(f[0]);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const launch={headless:true,...(process.env.ATLAS_BROWSER_EXECUTABLE?{executablePath:process.env.ATLAS_BROWSER_EXECUTABLE}:{})};
if(engine==='chromium')launch.args=['--no-sandbox'];
let browser;
const events=[];let result={engine,arm,events};
try{
 browser=await pw[engine].launch({...launch,timeout:30000});
 result.version=browser.version();
 const page=await browser.newPage();
 await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
 await page.exposeFunction('recordAtlasEvent',e=>{events.push(e); if(e.kind==='job-end'||e.kind==='job-error'||e.kind==='worker-terminate')console.log(JSON.stringify(e));});
 await page.goto(origin);
 result=await page.evaluate(async ({entries,arm,program})=>{
  const {decompressReference}=await import('/styles/reference-decode.mjs');
  const {createReferenceDecodePool}=await import('/styles/reference-decode-pool.mjs');
  const records=[];let workerId=0;const created=[];
  const emit=async e=>{const v={...e,at:Date.now()};records.push(v);await window.recordAtlasEvent(v)};
  function factory(){
   const w=new Worker('/styles/reference-decode-worker.mjs',{type:'module'}),id=++workerId;created.push(w);
   void emit({kind:'worker-spawn',worker:id});
   const post=w.postMessage.bind(w);
   w.postMessage=(data,transfer)=>{void emit({kind:'worker-dispatch',worker:id,job:data.id,bytes:data.bytes.byteLength});return post(data,transfer);};
   const terminate=w.terminate.bind(w);
   w.terminate=()=>{void emit({kind:'worker-terminate',worker:id});terminate();};
   return w;
  }
  const pool=createReferenceDecodePool({size:2,maxQueued:6,createWorker:factory});
  const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
  const inputBuffers=new Map();
  for(const t of entries){const b=await (await fetch('/'+t.key+'.pbf.gz')).arrayBuffer();if(b.byteLength!==t.bytes||await hash(b)!==t.sha256)throw Error('bad input '+t.key);inputBuffers.set(t.key,b);}
  await emit({kind:'preload-complete',tiles:inputBuffers.size,bytes:[...inputBuffers.values()].reduce((a,b)=>a+b.byteLength,0)});
  const epoch=performance.now();
  async function one(t,seq,forceAbort=false,targetOffset=0){
   const input=inputBuffers.get(t.key);
   const drift=performance.now()-epoch-targetOffset;
   const ctrl=new AbortController();let timer;let local;
   const start=performance.now();await emit({kind:'job-start',seq,key:t.key,bytes:t.bytes,forceAbort,targetOffset,drift});
   try{
    const bounded=new Promise((_,reject)=>timer=setTimeout(()=>{const e=Error(forceAbort?'intentional abort':'native deadline');ctrl.abort(e);reject(e)},forceAbort?0:15000));
    const decode=arm==='direct'?decompressReference(input):arm==='fresh'
      ?(()=>{local=factory();return createReferenceDecodePool({size:1,maxQueued:1,createWorker:()=>local})(input,8*1024**2,ctrl.signal)})()
      :pool(input,8*1024**2,ctrl.signal);
    const value=await Promise.race([decode,bounded]);
    if(forceAbort)throw Error('abort control unexpectedly completed');
    if(value.byteLength!==t.decodedBytes||await hash(value)!==t.decodedSha256)throw Error('wrong decode');
    await emit({kind:'job-end',seq,key:t.key,ms:performance.now()-start,decodedBytes:value.byteLength});
    return {ok:true};
   }catch(e){await emit({kind:'job-error',seq,key:t.key,ms:performance.now()-start,error:String(e.message)});return {ok:false,expected:forceAbort&&/intentional abort/.test(String(e.message))};}
   finally{clearTimeout(timer);if(local)local.terminate();}
  }
  const byKey=new Map(entries.map(t=>[t.key,t])),pending=[];
  for(const row of program){
   const t=byKey.get(row.key);if(!t||t.sha256!==row.sha256)throw Error('program input digest');
   // Replay the observed dispatch cadence. Do not await each job before the next
   // scheduled start; preserve the overlap and original pool queue bound.
   const delta=epoch+row.offsetMs-performance.now();
   if(delta>0)await new Promise(r=>setTimeout(r,delta));
   pending.push(one(t,row.jobId,false,row.offsetMs));
  }
  const cases=await Promise.all(pending);
  const status=cases.every(r=>r.ok)?'complete':'failed';
  await emit({kind:'idle-start',workers:workerId});await new Promise(r=>setTimeout(r,10000));await emit({kind:'idle-end',workers:workerId});
  for(const w of created)try{w.terminate()}catch{}
  return {status,cases,records};
 },{entries,arm,program});
 result={engine,arm,workload,version:browser.version(),...result,events};
} catch(e){result={...result,error:String(e?.stack||e),status:'failed'}} 
finally{try{if(browser)await browser.close()}finally{await new Promise(r=>server.close(r));await writeFile(output,JSON.stringify(result,null,2)+'\n');}}
if(result.status!=='complete')process.exitCode=1;
