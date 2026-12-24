const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),crypto=require('node:crypto');
const {webkit,chromium,firefox}=require('../atlas-0140-reference/main/node_modules/playwright');
const generation='b0bbe9ea2e5243c366465d72';
const expected=['2dfc24c4235f201b728238dde476c8f99b16da01b12d376782146ef5c8bffca8','40e476cae2936021ab4f3f8446a04a4dd5cc03c1422b448f81277dfdc756a5b4'];
const paths={
 '/':'<html><head></head><body></body></html>',
 '/stock.mjs':'stock.mjs','/asset-request.mjs':'asset-request.mjs','/bounded-reader.mjs':'bounded-reader.mjs','/isolated.mjs':'isolated.mjs','/decode-worker.mjs':'decode-worker.mjs','/pool.mjs':'pool.mjs',
 '/data/manifest.json':'fixtures/manifest.json',[`/data/generations/${generation}/index.json`]:'fixtures/index.json',
 [`/data/generations/${generation}/6/32/21.pbf.gz`]:'fixtures/6-32-21.pbf.gz',
 [`/data/generations/${generation}/6/32/22.pbf.gz`]:'fixtures/6-32-22.pbf.gz'};
const requests=[];
const server=http.createServer((req,res)=>{
  const p=new URL(req.url,'http://127.0.0.1').pathname,v=paths[p];requests.push(p);
  if(!v){res.writeHead(404);res.end();return;}
  const body=p==='/'?v:fs.readFileSync(v);
  res.writeHead(200,{'Content-Type':p.endsWith('.mjs')?'text/javascript':p.endsWith('.json')?'application/json':p==='/'?'text/html':'application/octet-stream','Cache-Control':'no-store'});
  res.end(body);
});
function deadline(p,ms){return new Promise((resolve,reject)=>{let t=setTimeout(()=>reject(Error('outer deadline')),ms);p.then(v=>{clearTimeout(t);resolve(v)},e=>{clearTimeout(t);reject(e)})})}
(async()=>{
 const kind=process.argv[2]||'webkit';const iterations=Number(process.argv[3]||30);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
 const engine={webkit,chromium,firefox}[kind], opts={headless:true};
 if(kind==='chromium'){opts.executablePath=path.resolve('../font-0135-cbdt/chrome159/chrome-headless-shell-linux64/chrome-headless-shell');opts.args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'];}
 if(kind==='firefox'){opts.executablePath=path.resolve('../atlas-2040-owner/browsers/firefox-1555/firefox/firefox');}
 browser=await engine.launch(opts);
 const page=await browser.newPage();let blocked=[];
 await page.route('**/*',route=>{if(route.request().url().startsWith(url+'/'))return route.continue();blocked.push(route.request().url());return route.abort()});
 await page.goto(url);
 const raw=await deadline(page.evaluate(async({generation,expected,iterations})=>{
  const stock=await import('/stock.mjs'),bounded=await import('/bounded-reader.mjs'),worker=await import('/isolated.mjs'),{createDecodePool}=await import('/pool.mjs');
  const pool=createDecodePool();
  const keys=['6/32/21','6/32/22'];
  const compressed=await Promise.all(keys.map(async k=>await(await fetch('/data/generations/'+generation+'/'+k+'.pbf.gz')).arrayBuffer()));
  const hex=async a=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',a)),x=>x.toString(16).padStart(2,'0')).join('');
  let last=performance.now(),beat=0,maxGap=0;
  let timer=setInterval(()=>{let t=performance.now();maxGap=Math.max(maxGap,t-last);last=t;beat++},10);
  const durations={stock:[],isolated:[],pool:[]};let byteEqual=0;
  try{
    for(let i=0;i<iterations;i++){
      // Alternate order to reduce warm-up/order effects.
      for(const kind of (i%2?['pool','isolated','stock']:['stock','isolated','pool'])){
        let start=performance.now();
        const outputs=await Promise.all(compressed.map(z=>kind==='stock'?stock.decompressReference(z,8*1024**2):kind==='isolated'?worker.boundedDecode(z,8*1024**2):pool.bounded(z,8*1024**2)));
        durations[kind].push(performance.now()-start);
        for(let j=0;j<2;j++){if(await hex(outputs[j])!==expected[j])throw Error('byte changed');byteEqual++;}
      }
    }
    const negatives=[];
    for(const kind of ['stock','isolated','pool']) for(const type of ['cap','crc','truncated']){
      const z=compressed[0].slice(0),copy=new Uint8Array(z);
      if(type==='crc') copy[copy.length-8]^=1;
      const bytes=type==='truncated'?z.slice(0,z.byteLength-12):z;
      try{await(kind==='stock'?stock.decompressReference(bytes,type==='cap'?64:8*1024**2):kind==='isolated'?worker.boundedDecode(bytes,type==='cap'?64:8*1024**2):pool.bounded(bytes,type==='cap'?64:8*1024**2));negatives.push({kind,type,rejected:false})}
      catch(e){negatives.push({kind,type,rejected:true,name:e.name})}
    }
    const beforeBeat=beat,hangStart=performance.now();let hangRejected=false;
    try { await worker.boundedDecode(compressed[0],8*1024**2,250,true); } catch(e){hangRejected=e.name==='TimeoutError'}
    const hang={rejected:hangRejected,elapsed:performance.now()-hangStart,heartbeats:beat-beforeBeat};
    const before=pool.statistics(),start=performance.now();
    const [stalled,peer]=await Promise.allSettled([pool.bounded(compressed[0],8*1024**2,true,250),pool.bounded(compressed[1],8*1024**2)]);
    const pooled={stalled:stalled.status==='rejected'?stalled.reason.name:stalled.status,peer:peer.status==='fulfilled'&&await hex(peer.value)===expected[1],elapsed:performance.now()-start,before,after:pool.statistics()};
    const returned=await pool.bounded(compressed[0],8*1024**2);pooled.returnExact=await hex(returned)===expected[0];pooled.recovered=pool.statistics();
    // Queued consumer cancellation and pool bound: one running worker + one queued
    // request. A third admission must reject; cancelling the queued request
    // must leave the first one independently bounded.
    const one=createDecodePool({size:1,maxQueued:1}),controller=new AbortController();
    const stuck=one.bounded(compressed[0],8*1024**2,true,250).catch(e=>e.name);
    const queued=one.decode(compressed[1],8*1024**2,controller.signal).catch(e=>e.name);
    const full=await one.bounded(compressed[0],8*1024**2).then(()=> 'unexpected',e=>e.message);
    controller.abort();const queuedResult=await queued,stuckResult=await stuck;
    const cancellation={full,queuedResult,stuckResult,statistics:one.statistics()};one.dispose();
    // Reader-level non-settling decoder: stock read timeout only covers transfer.
    // Bounded candidate evicts failed pending decode; same key must recover, not cached empty.
    const results=[];
    for(const [kind,mod] of [['stock',stock],['bounded',bounded]]){
      let calls=0,requests=0;
      const reader=mod.createReferenceReader({root:new URL('/data/',location.href),timeout:500,
        fetcher:(u,o)=>{requests++;return fetch(u,o)},decompress:(bytes,max,signal)=>++calls===1?new Promise(()=>{}):kind==='stock'?stock.decompressReference(bytes,max):pool.decode(bytes,max,signal)});
      const p=reader.tile(keys[0]);let first=await Promise.race([p.then(()=> 'resolved',e=>e.name),new Promise(r=>setTimeout(()=>r('unsettled'),750))]);
      let retry=await Promise.race([reader.tile(keys[0]).then(async b=>await hex(b)===expected[0]?'exact':'wrong',e=>e.name),new Promise(r=>setTimeout(()=>r('unsettled'),1000))]);
      results.push({kind,first,retry,calls,requests,statistics:reader.statistics()});
    }
    return {ua:navigator.userAgent,iterations,durations,byteEqual,negatives,hang,pooled,cancellation,results,heartbeat:{beat,maxGap},pool:pool.statistics()};
  } finally {clearInterval(timer);pool.dispose()}
 },{generation,expected,iterations}),90000);
 const result={kind,version:browser.version(),raw,requests:requests.length,blocked};
 fs.writeFileSync('pool-result-'+kind+'.json',JSON.stringify(result,null,2)+'\n');
 console.log(JSON.stringify({kind,version:result.version,byteEqual:raw.byteEqual,negatives:raw.negatives,hang:raw.hang,results:raw.results,heartbeat:raw.heartbeat,blocked}));
 }finally{if(browser) await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;server.close()});
