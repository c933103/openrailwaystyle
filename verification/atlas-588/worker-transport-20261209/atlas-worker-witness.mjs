import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import {performance} from 'node:perf_hooks';

const root=resolve(process.env.ATLAS_ROOT || '.');
const require=createRequire(root+'/package.json');
const {chromium,webkit}=require('playwright');
const vt=require('vt-pbf');
const engine=process.env.WITNESS_ENGINE || 'chromium';
const protocol=process.env.WITNESS_PROTOCOL || 'http';
assert.ok(['http','delegated'].includes(protocol));
assert.ok(['chromium','webkit'].includes(engine));
const path=resolve(root,'styles/vendor/maplibre-gl-5.24.0-atlas.7.js');
const renderer=await readFile(path);
const hash=b=>createHash('sha256').update(b).digest('hex');
assert.equal(hash(renderer),'270223788b5bac232fb4c0e26fdfb4f46a40b378e713b9ba5b7ffc2ae5405038');
const tile=vt.fromGeojsonVt({atlas_mainline_overview:{features:[{
 type:2,id:32,tags:{id:'witness-rail'},geometry:[[[200,2048],[3890,2048]]],
}]}});
let origin;
const records=[], bodies=new Map(), heldTiles=new Map(), workerReports=new Map();
const record=(id,kind,details={})=>{assert.ok(records.length<4500);records.push({id,kind,t:Math.round(performance.now()),...details});};
const duration=1100;
const html='<!doctype html><body style="margin:0"><div id="map" style="width:390px;height:450px"></div></body>';
const host=createServer((req,res)=>{
 const u=new URL(req.url,origin),id=u.searchParams.get('id');
 res.setHeader('Cache-Control','no-store');
 if(u.pathname==='/maplibre.js'){res.setHeader('content-type','text/javascript');res.end(renderer);return;}
 if(u.pathname==='/fixture'){res.setHeader('content-type','text/html');res.end(html);return;}
 if(u.pathname==='/pulse'){
  const lane=u.searchParams.get('lane');
  if(!/^[a-z-]{1,40}$/.test(id??'')||!['page','raf','worker','worker-ready','worker-hold-start','worker-hold-end'].includes(lane)){res.writeHead(400).end();return;}
  record(id,lane);res.writeHead(204).end();return;
 }
 if(u.pathname==='/worker-report'&&req.method==='POST'&&/^[a-z-]{1,40}$/.test(id??'')){
  let body='';
  req.on('data',chunk=>{body+=chunk;if(body.length>10000)req.destroy();});
  req.on('end',()=>{
   try{
    const a=JSON.parse(body);assert.ok(Array.isArray(a)&&a.length>0&&a.length<=96&&a.every(Number.isFinite));
    workerReports.set(id,a);record(id,'worker-local-report',{count:a.length});res.writeHead(204).end();
   }catch{res.writeHead(400).end();}
  });return;
 }
 if(u.pathname==='/worker.js' && bodies.has(id)){
  record(id,'native-worker-request');
  res.setHeader('content-type','text/javascript');res.end(bodies.get(id));return;
 }
 if(u.pathname.startsWith('/tile/') && id){
  record(id,'tile-start',{name:u.pathname});
  res.setHeader('content-type','application/x-protobuf');
  res.once('finish',()=>record(id,'tile-finish',{name:u.pathname}));
  const queue=heldTiles.get(id);
  if(queue){queue.push(()=>res.end(tile));return;}
  res.end(tile);return;
 }
 res.writeHead(404).end();
});
await new Promise(resolve=>host.listen(0,'127.0.0.1',resolve));
origin='http://127.0.0.1:'+host.address().port;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const browser=await ({chromium,webkit}[engine]).launch({headless:true,...(engine==='chromium'?{
 executablePath:process.env.WITNESS_CHROMIUM,
 args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox']
}:{})});
const all=[];
async function until(test, label, limit=8000){
 const end=performance.now()+limit;while(performance.now()<end){if(test())return;await pause(30);}
 throw new Error('Missing witness: '+label);
}
function workerTail(id){return `\n;(() => {
 const base=${JSON.stringify(origin+'/pulse?id='+id+'&lane=')};
 const pulse=kind=>fetch(base+kind,{cache:'no-store'}).catch(()=>{});
 pulse('worker-ready');
 const ticks=[];
 setInterval(()=>{if(ticks.length===96)ticks.shift();ticks.push(performance.timeOrigin+performance.now());void pulse('worker');},100);
 self.addEventListener('message',e=>{
  if(e.data?.atlasWitnessSnapshot===true){
   e.stopImmediatePropagation();
   void fetch(${JSON.stringify(origin+'/worker-report?id='+id)},{method:'POST',body:JSON.stringify(ticks)}).catch(()=>{});
   return;
  }
  if(e.data?.atlasWitnessHold!==true)return;
  e.stopImmediatePropagation();
  void pulse('worker-hold-start').then(()=>{
   const end=performance.now()+${duration};while(performance.now()<end){}
   return pulse('worker-hold-end');
  });
 },{capture:true});
})();`;}
function pulses(id,lane,start,end){return records.filter(x=>x.id===id&&x.kind===lane&&x.t>=start&&x.t<=end).length;}
try {
 for(const variant of (engine==='webkit'
   ?[{transport:'native',interceptLoopback:true},{transport:'native',interceptLoopback:false},{transport:'cached-replay',interceptLoopback:false},{transport:'replay',interceptLoopback:false}]
   :[{transport:'native',interceptLoopback:true},{transport:'native',interceptLoopback:false},{transport:'blob',interceptLoopback:false}])) {
  const {transport,interceptLoopback}=variant;
  const id=engine+'-'+transport+(interceptLoopback?'-routed':'');
  const context=await browser.newContext({viewport:{width:390,height:450},serviceWorkers:'block'});
  const attempted=[];
  await context.route(url=>/^https?:$/.test(url.protocol)&&(interceptLoopback||url.origin!==origin),route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin)return route.continue();
    attempted.push(url.origin);return route.abort();
  });
  const page=await context.newPage();
  let routeCount=0,originalHash,originalSource;
  await page.addInitScript(()=>{
    const create=URL.createObjectURL.bind(URL);
    window.atlasBlobs=new Map();
    URL.createObjectURL=b=>{const url=create(b);window.atlasBlobs.set(url,b);return url;};
    const NativeWorker=window.Worker;
    window.atlasWorkers=[];
    window.Worker=class extends NativeWorker {
      constructor(...args){super(...args);window.atlasWorkers.push(this);}
    };
  });
  if(transport.endsWith('replay'))await context.route('blob:'+origin+'/**',async route=>{
    const url=route.request().url();record(id,'blob-route-open');
    const body=transport==='replay'?await page.evaluate(async url=>window.atlasBlobs.get(url)?.text()??null,url):originalSource;
    assert.equal(hash(body??''),originalHash);routeCount++;
    await route.fulfill({contentType:'text/javascript',body:body+workerTail(id)});
    record(id,'blob-route-fulfilled');
  });
  await page.goto(origin+'/fixture');
  await page.addScriptTag({url:origin+'/maplibre.js'});
  const source=await page.evaluate(async()=>{const all=[...atlasBlobs.values()];if(all.length!==1)throw new Error('Expected one original renderer worker Blob');return all[0].text();});
  originalSource=source;originalHash=hash(source);
  assert.ok(source.includes('var sharedModule = {}; ('));
  if(transport==='native')bodies.set(id,source+workerTail(id));
  await page.evaluate(({origin,id,transport,tail,protocol})=>{
    const pulse=lane=>fetch(origin+'/pulse?id='+id+'&lane='+lane,{cache:'no-store'}).catch(()=>{});
    setInterval(()=>pulse('page'),100);
    let last=0;function tick(now){if(now-last>=95){last=now;void pulse('raf');}requestAnimationFrame(tick);}requestAnimationFrame(tick);
    if(transport==='native')maplibregl.setWorkerUrl(origin+'/worker.js?id='+id);
    if(transport==='blob'){const b=[...atlasBlobs.values()][0];maplibregl.setWorkerUrl(URL.createObjectURL(new Blob([b,tail],{type:'text/javascript'})));}
    maplibregl.setWorkerCount(1);
    if(protocol==='delegated')maplibregl.addProtocol('witnessrail',async (p,c)=>{
      const submitted=new URL(p.url);
      if(submitted.protocol!=='witnessrail:'||submitted.hostname!=='witness'||!submitted.pathname.startsWith('/tile/')) throw new Error('Unexpected delegated fixture URL');
      const response=await fetch(new URL(submitted.pathname+submitted.search,origin),{signal:c.signal,cache:'no-store'});
      if(!response.ok) throw new Error('Synthetic tile HTTP '+response.status);
      return {data:await response.arrayBuffer()};
    });
    const tileTemplate=(protocol==='http'?origin:'witnessrail://witness')+'/tile/{z}/{x}/{y}?id='+id;
    window.mapWitness=new maplibregl.Map({container:'map',center:[0,0],zoom:0,minZoom:-1,fadeDuration:0,
      canvasContextAttributes:{preserveDrawingBuffer:true},
      style:{version:8,sources:{rail:{type:'vector',tiles:[tileTemplate],minzoom:0,maxzoom:6}},
        layers:[{id:'bg',type:'background',paint:{'background-color':'#eee'}},{id:'rail',type:'line',source:'rail','source-layer':'atlas_mainline_overview',paint:{'line-color':'#131313','line-width':6}}]}});
  },{origin,id,transport,tail:workerTail(id),protocol});
  await until(()=>pulses(id,'worker-ready',0,Infinity)===1,id+' renderer worker started');
  await page.waitForFunction(()=>mapWitness.loaded()&&mapWitness.queryRenderedFeatures({layers:['rail']}).some(f=>f.properties.id==='witness-rail'));
  const painted=await page.evaluate(()=>{
    const canvas=mapWitness.getCanvas(),gl=canvas.getContext('webgl2'),pt=mapWitness.project([0,0]),buf=new Uint8Array(4);
    const k=canvas.width/mapWitness.getContainer().clientWidth;
    gl.readPixels(Math.floor(pt.x*k),canvas.height-1-Math.floor(pt.y*k),1,1,gl.RGBA,gl.UNSIGNED_BYTE,buf);
    return [...buf];
  });
  assert.ok(painted[0]<70&&painted[3]===255,'The synthetic rail must paint in the real renderer, not only load');
  await until(()=>['worker','page','raf'].every(lane=>pulses(id,lane,0,Infinity)>=4),id+' normal clocks');
  const begin=performance.now();
  const mainWindow=await page.evaluate(ms=>{const start=performance.now(),stop=start+ms;while(performance.now()<stop){}
    return [performance.timeOrigin+start,performance.timeOrigin+performance.now()];},duration);
  const pageHold=Object.fromEntries(['page','worker','raf'].map(lane=>[lane,pulses(id,lane,begin+220,begin+820)]));
  assert.equal(pageHold.page,0);assert.equal(pageHold.raf,0);
  await pause(300);
  await page.evaluate(()=>atlasWorkers[0].postMessage({atlasWitnessSnapshot:true}));
  await until(()=>workerReports.has(id),id+' worker local ticks after page resumed');
  const report=workerReports.get(id);
  const [localStart,localEnd]=mainWindow;
  const inner=report.filter(t=>t>=localStart+220&&t<=localStart+820).length;
  assert.ok(report.some(t=>t<localStart)&&report.some(t=>t>localEnd-250),'Observe worker clock before and after the test window');
  pageHold.workerLocal=inner;
  pageHold.workerTiming=inner>=3
    ?pageHold.worker>=3?'ticks-and-delivery':'ticks-with-delayed-http'
    :'fewer-than-three-local-ticks-during-page-hold';
  record(id,'page-hold-observation',{windowEpochMs:mainWindow,pageHold});
  if(engine==='chromium')assert.ok(inner>=3&&pageHold.worker>=3,'Chromium control should still distinguish page and worker');
  await page.evaluate(()=>atlasWorkers[0].postMessage({atlasWitnessHold:true}));
  await until(()=>pulses(id,'worker-hold-start',0,Infinity)===1,id+' worker hold');
  const held=records.find(x=>x.id===id&&x.kind==='worker-hold-start').t;
  await until(()=>pulses(id,'worker-hold-end',0,Infinity)===1,id+' worker resumed');
  const workerHold=Object.fromEntries(['page','worker','raf'].map(lane=>[lane,pulses(id,lane,held+220,held+820)]));
  assert.equal(workerHold.worker,0);assert.ok(workerHold.page>=3);assert.ok(workerHold.raf>=3);
  assert.equal(pulses(id,'tile-start',0,Infinity),pulses(id,'tile-finish',0,Infinity));
  const release=[];
  heldTiles.set(id,release);
  const prior=pulses(id,'tile-start',0,Infinity);
  await page.evaluate(()=>mapWitness.jumpTo({center:[17,12],zoom:3}));
  await until(()=>pulses(id,'tile-start',0,Infinity)>prior&&release.length>0,id+' fresh HTTP tiles held');
  const heldResponse=performance.now();
  await pause(680);
  const networkHold=Object.fromEntries(['page','worker','raf','tile-finish'].map(lane=>[lane,pulses(id,lane,heldResponse+50,heldResponse+630)]));
  assert.equal(networkHold['tile-finish'],0);
  for(const key of ['page','worker','raf'])assert.ok(networkHold[key]>=3,'Only HTTP tile completion should stop during the held-response control');
  heldTiles.delete(id);for(const send of release)send();
  await page.waitForFunction(()=>mapWitness.getZoom()===3&&mapWitness.loaded()&&mapWitness.queryRenderedFeatures({layers:['rail']}).some(f=>f.properties.id==='witness-rail'),null,{timeout:10000});
  assert.deepEqual(attempted,[]);
  assert.equal(records.filter(x=>x.id===id&&x.kind==='tile-start').length,records.filter(x=>x.id===id&&x.kind==='tile-finish').length);
  assert.ok(records.some(x=>x.id===id&&x.kind==='tile-finish'));
  assert.equal(routeCount,transport.endsWith('replay')?1:0);
  assert.equal(pulses(id,'native-worker-request',0,Infinity),transport==='native'?1:0);
  const result={engine,browserVersion:browser.version(),transport,interceptLoopback,protocol,originalHash,painted,pageHold,workerHold,networkHold,routeCount};
  all.push(result);console.log(JSON.stringify(result));await context.close();
 }
 assert.equal(new Set(all.map(r=>r.originalHash)).size,1);
} finally {
 for(const callbacks of heldTiles.values())for(const send of callbacks)send();
 heldTiles.clear();
 await writeFile(process.env.WITNESS_OUTPUT||'atlas-worker-witness.json',JSON.stringify({rendererSha256:hash(renderer),all,records,workerLocalTicks:[...workerReports]},null,2)+'\n');
 await browser.close().finally(()=>new Promise(resolve=>host.close(resolve)));
}
