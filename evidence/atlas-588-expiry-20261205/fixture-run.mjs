import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createTileDemand} from './tile-demand.mjs';
import {createTileDemand as singleTileDemand} from './tile-demand-single.mjs';
import {createRequestPool} from '../../styles/request-pool.mjs';
const mode=process.argv[2]||'old';
const requireFix=process.env.REQUIRE_CURRENT_WORK==='1';
const source=await readFile(new URL('fixture-'+mode+'.js',import.meta.url),'utf8');
const spin=async()=>{for(let i=0;i<35;i++)await Promise.resolve();};
const realm=(worker=false)=>{
 const d=new JSDOM('',{url:'https://atlas.fixture.invalid',runScripts:'outside-only'}), w=d.window;
 w.MessageChannel=class {port1={postMessage(){}};port2={onmessage:null};};
 w.TextEncoder=TextEncoder; w.TextDecoder=TextDecoder;
 w.ImageData=class ImageData{}; w.ArrayBuffer=ArrayBuffer; w.Uint8Array=Uint8Array;
 w.AbortController=AbortController; w.AbortSignal=AbortSignal;
 if(worker)w.WorkerGlobalScope=class {static [Symbol.hasInstance](candidate){return candidate===w.self;}};
 w.eval(source);
 return [d,w,w.fixtureMapLibre];
};
async function scenario(caseName){
 const late=caseName==='late-envelope';
 const cache=caseName.startsWith('cache-');
 const patched=mode!=='old';
 const [d,main,A]=realm(),[dw,w,B]=realm(true);
 const down=[],up=[],trace=[],starts=[],pending=new Map(),workerRequests=new Map(),completed=[],rejected=[];
 const leases=mode==='gen'?createTileDemand():singleTileDemand(); main.__atlasFixtureDemand=leases;
 const fakeEndpoint=(inbound,outbound)=>({
   addEventListener(_,f){inbound.listener=f;},removeEventListener(){},
   postMessage(m,opts){try {outbound.push(structuredClone(m,{transfer:opts?.transfer??[]}));} catch(e){console.error('bad-envelope',m.type, (opts?.transfer??[]).map(x=>[x.constructor.name,x.byteLength]),e);throw e;} }
 });
 const m=new A.Actor(fakeEndpoint(up,down),'normal-map');
 const m2=new A.Actor(fakeEndpoint(up,down),'survivor-map');
 const g=new A.Actor({addEventListener(){},removeEventListener(){},postMessage(ev,opts){
    down.push(structuredClone(ev,{transfer:opts?.transfer??[]}));}},A.GLOBAL_DISPATCHER_ID);
 const wa=new B.Actor(fakeEndpoint(down,up));
 w.worker={actor:wa};
 const T=A.MessageType;
 const admitted=[];
 const workerKey=(mapId,uid)=>[mapId,uid].join(':');
 const pool=createRequestPool({concurrency:1,perOrigin:1,retries:[],timeout:4000,fetcher(url,{signal}){
   starts.push(url);
   return new Promise((resolve,reject)=>{
     pending.set(url,()=>resolve(new Response(new Uint8Array([3]))));
     signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
   });
 }});
 let withheld;
 g.registerMessageHandler(T.getResource,async (_map,params,controller)=>{
  trace.push({path:params.url,lease:params.atlasTileDemand??null});
  const signal=patched?leases.signalFor(params,controller.signal):controller.signal;
  try { signal.throwIfAborted(); admitted.push(params.atlasTileDemand??null); const result=new main.Object(); result.data=(await pool.get('https://local.fake/'+params.url.split('://')[1],signal)).slice(0);return result; } catch(ex) {throw new main.Error(ex.message);}
 });
 const load=async (_map,params,controller)=>{
  const native=new w.AbortController();workerRequests.set(workerKey(_map,params.uid),native);
  controller.signal.addEventListener('abort',()=>native.abort(),{once:true});
  const p=params.overzoomParameters?.overzoomRequest??params.request;
  if((cache || caseName==='two-map-shared-eviction') && _map==='normal-map' && p.url.endsWith('/cache-tile')) {
    return new Promise((resolve,reject)=>{
      withheld=()=>B.getArrayBuffer(p,native).then(resolve,reject);
    });
  }
  if(late && p.url.includes('late')) {
    withheld=()=>B.getArrayBuffer(p,native);
    return new Promise(()=>{});
  }
  return B.getArrayBuffer(p,native);
 };
 for(const type of [T.loadTile,T.reloadTile])wa.registerMessageHandler(type,load);
 for(const t of [T.abortTile,T.removeTile])wa.registerMessageHandler(t,async (_map,p)=>{workerRequests.get(workerKey(_map,p.uid))?.abort();return null;});
 const pump=async()=>{
  for(let i=0;(down.length||up.length||wa.taskQueue.length)&&i<100;i++){
   while(down.length)wa.receive({data:down.shift()});
   while(up.length){
    const e=up.shift(); if(e.targetMapId===A.GLOBAL_DISPATCHER_ID||e.type==='<cancel>')g.receive({data:e});
    else if(e.targetMapId==='survivor-map')m2.receive({data:e});
    else {m.receive({data:e});m2.receive({data:e});}
   }
   if(wa.taskQueue.length)wa.process();
   await spin();
  }
 };
 try{
  let releaseTransform;
  const vs=new A.VectorTileSource('rail',{tiles:[]},{getActor:()=>m});
  vs.tiles=['atlasrail://{z}/{x}/{y}'];vs.map={getPixelRatio:()=>1,style:{projection:{}},showCollisionBoxes:false,
    _requestManager:{transformRequest(url){const route=urls.get(url)??url; const params=main.JSON.parse(JSON.stringify({url:route}));
      if(route.endsWith('/transform-gated') || route.endsWith('/evict-during-transform')) return new Promise(ok=>{releaseTransform=()=>ok(params);});return params;}}};
  const urls=new Map();
  let seq=0;const tiles=new Map();
  const start=(k,path,opts={})=>{
   const tileID=new A.OverscaledTileID(6,0,6,++seq,0);
   const orig=tileID.canonical.url(vs.tiles,1,'xyz');
   urls.set(orig,'atlasrail://'+path);
   const tile={tileID,uid:seq,uses:1,state:'loading',aborted:false,hasData:()=>false,unloadVectorData(){},loadVectorData(data){if(data){completed.push(k);this.state='loaded';}},
    hasSymbolBuckets:false,...opts};
   if(k==='overzoom') {
     tile.tileID=new A.OverscaledTileID(7,0,7,74,0);
     const child=tile.tileID.canonical.url(vs.tiles,1,'xyz');
     const parent=tile.tileID.scaledTo(6).canonical.url(vs.tiles,1,'xyz');
     urls.set(child,'atlasrail://overzoom-child-unused');urls.set(parent,'atlasrail://overzoom-parent-used');
   }
   tiles.set(k,tile);
   const promise=vs.loadTile(tile).catch((e)=>{rejected.push({k,message:e.message});});
   return {tile,promise};
  };
  const tm=Object.create(A.TileManager.prototype);
  Object.assign(tm,{_source:vs,map:{_fadeDuration:300},_inViewTiles:{getAllIds:()=>[...tiles.keys()],
   getTileById:id=>tiles.get(id),deleteTileById:id=>tiles.delete(id),getAllTiles:()=>[...tiles.values()]},_clearTileReloadTimer(){}});
  tm._outOfViewCache=new A.TileCache(2,tile=>tm._unloadTile(tile));
  if(caseName.startsWith('expiry-overlap')){
    const discard=caseName==='expiry-overlap-dispose';
    const {tile}=start('expiry','shared-refresh',{state:'expired',hasData:()=>true,getExpiryTimeout:()=>undefined});
    await spin();await pump();
    assert.equal(starts.length,1);
    tm._tileLoaded=()=>{};
    let errors=0;vs.on('error',()=>errors++);
    const second=tm._reloadTile('expiry','expired');
    await spin();await pump();
    if(requireFix)assert.equal(admitted.length,2,'explicit expiry reload failed to register a separate tile generation');
    if(mode==='gen')assert.notEqual(admitted[0],admitted[1]);
    assert.equal(starts.length,1,'two reads of the same URL must coalesce');
    if(discard)tm.onRemove(vs.map);
    for(const f of pending.values())f();
    let settled=false;
    second.then(()=>settled=true,()=>settled=true);
    for(let i=0;!settled&&i<12;i++) {
      await new Promise(setImmediate);
      await pump();
    }
    if(discard){
      // Pinned Actor.sendAsync deliberately leaves an aborted promise pending.
      // It must, however, remove all of its resolve/reject records and queue entries.
      assert.equal(Object.keys(m.resolveRejects).length,0,'evicted expiry retained an actor callback');
      assert.equal(wa.taskQueue.length,0,'evicted expiry retained queued actor work');
    } else {
      assert.ok(settled,'still-needed expiry reload did not settle');
      await second;
    }
    assert.equal(errors,0,'a genuine overlapping expiry generated an application error');
    if(mode==='gen'){
      assert.deepEqual(completed,discard?[]:['expiry'],'only the current generation may update the tile');
      assert.equal(leases.activeCount(),0);
    }
    return {mode,caseName,trace,starts,completed,rejected,active:leases.activeCount(),admitted,errors,retainedActorCallbacks:Object.keys(m.resolveRejects).length};
  }
  if(caseName==='two-map-shared-eviction'){
    const a=start('old-map','cache-tile',{state:'expired',hasData:()=>true,getExpiryTimeout:()=>undefined});
    const other=new A.VectorTileSource('rail',{tiles:[]},{getActor:()=>m2});
    other.tiles=vs.tiles;
    other.map={...vs.map,_requestManager:{transformRequest:()=>main.JSON.parse('{"url":"atlasrail://cache-tile"}')}};
    const tile={tileID:a.tile.tileID,uid:a.tile.uid,state:'expired',aborted:false,loadVectorData(data){if(data)completed.push('survivor');}};
    const b=other.loadTile(tile);
    await spin();await pump();
    assert.ok(withheld);
    assert.deepEqual(starts,['https://local.fake/cache-tile']);
    assert.equal(admitted.length,1,'one admitted request from the surviving map');
    const surviving=admitted[0];
    tm.onRemove(vs.map);
    void withheld().catch(()=>{});
    const at=up.findIndex(e=>e.targetMapId===A.GLOBAL_DISPATCHER_ID);
    assert.ok(at>=0);g.receive({data:up.splice(at,1)[0]});await spin();
    if(requireFix)assert.deepEqual(admitted,[surviving],'replaced map must not reuse surviving map lease');
    await pump();
    for(const f of pending.values())f();
    await spin();await pump();await b;
    assert.deepEqual(completed,['survivor']);
    assert.deepEqual(starts,['https://local.fake/cache-tile']);
    if((mode==='evict'||mode==='gen'))assert.equal(leases.activeCount(),0);
    return {mode,caseName,trace,starts,completed,rejected,active:leases.activeCount(),admitted};
  }
  if(cache) {
    const gated=caseName==='cache-transform-eviction', keep=caseName==='cache-reentry';
    const route=gated?'evict-during-transform':'cache-tile';
    const {tile}=start('expiry',route,{state:'expired',hasData:()=>true,getExpiryTimeout:()=>undefined});
    await spin();await pump();assert.deepEqual(starts,[]);
    if(gated)assert.ok(releaseTransform);else assert.ok(withheld);
    tm._removeTile('expiry');
    assert.ok(tm._outOfViewCache.has(tile.tileID),'an already decoded, expiring tile must enter the real cache');
    if(keep){
      const returned=tm._outOfViewCache.getAndRemove(tile.tileID);
      assert.equal(returned,tile);
      returned.uses++;tiles.set('expiry',returned);
    }else{
      tm.onRemove(vs.map);
      assert.ok(!tm._outOfViewCache.has(tile.tileID),'source removal must clear cached tile');
    }
    // Capture the late request before delivering worker-side remove notices.
    if(gated){
      releaseTransform();await spin();
      const at=down.findIndex(e=>e.type===T.loadTile);
      if(at>=0){wa.receive({data:down.splice(at,1)[0]});wa.process();await spin();}
    }else void withheld().catch(()=>{});
    const actual=up.findIndex(e=>e.targetMapId===A.GLOBAL_DISPATCHER_ID);
    if(actual>=0){g.receive({data:up.splice(actual,1)[0]});await spin();}
    const providerAdmitted=starts.length;
    if(keep)assert.equal(providerAdmitted,1,'retained cached demand must still reach source once');
    if(requireFix&&!keep)assert.equal(providerAdmitted,0,'evicted cached demand reached provider');
    for(const f of pending.values())f();
    await spin();await pump();
    if(keep)assert.deepEqual(completed,['expiry'],'reentered tile must finish');
    if((mode==='evict'||mode==='gen')&&!keep){
      assert.deepEqual(completed,[],'evicted tile must not draw');
      assert.deepEqual(rejected,[],'disposal must not leak an unhandled tile error');
    }
    if((mode==='evict'||mode==='gen'))assert.equal(leases.activeCount(),0);
    return {mode,caseName,trace,starts,completed,rejected,active:leases.activeCount(),providerAdmitted};
  }
  if(caseName==='removed-before-transform') {
    start('transform','transform-gated');await spin();assert.ok(releaseTransform);
    tm._cleanUpVectorTiles({});releaseTransform();await spin();await pump();
    assert.deepEqual(starts,mode==='old'?['https://local.fake/transform-gated']:[]);
    for(const f of pending.values())f();await spin();await pump();
  } else if(caseName==='retained-overzoom') {
    vs.maxzoom=6;vs.map._zoomLevelsToOverscale=2;
    start('overzoom','ignored',{clearSymbolFadeHold(){}});await spin();await pump();tm._cleanUpVectorTiles({overzoom:true});
    assert.deepEqual(starts,['https://local.fake/overzoom-parent-used']);
    if(patched)assert.equal(typeof trace[0].lease,'number','lease must accompany actual parent request');
    for(const f of pending.values())f();await spin();await pump();
    assert.deepEqual(completed,['overzoom']);
  } else if(caseName==='reentrant-reload') {
    const {tile}=start('reload','reload-shared');await spin();await pump();
    const second=vs.loadTile(tile);await spin();assert.ok(tile.reloadPromise,'actual loading-path reentrancy not queued');
    for(const f of pending.values())f();await spin();await pump();await second;
    assert.deepEqual(starts,['https://local.fake/reload-shared']);
    assert.deepEqual(completed,['reload','reload']);
    if(patched)assert.notEqual(trace[0].lease,trace[1].lease,'reload generation must have its own lease');
  } else if(late){
   start('late','late-only');await spin();await pump();
   assert.ok(withheld);
   tm._cleanUpVectorTiles({});
   // Worker had already begun the operation. Deliver a late getResource
   // envelope before the worker sees retirement messages.
   const latePromise=withheld().catch(()=>{});
   const inbound=up.find(e=>e.targetMapId===A.GLOBAL_DISPATCHER_ID);
   assert.ok(inbound);up.splice(up.indexOf(inbound),1);g.receive({data:inbound});await spin();
   if(mode==='old')assert.ok(starts.some(x=>x.endsWith('/late-only')));
   await pump();void latePromise;
  }else{
   start('busy','active-old');start('stale','queued-old');start('overlap-old','shared');start('overlap-new','shared',{clearSymbolFadeHold(){}});
   const faded=start('fading','fade-parent',{hasSymbolBuckets:true,holdingForSymbolFade:()=>false,setSymbolHoldDuration(x){this.hold=x;}}).tile;
   await spin();await pump();assert.deepEqual(starts,['https://local.fake/active-old']);
   tm._cleanUpVectorTiles({'overlap-new':true});
   assert.ok(!tiles.has('stale')&&tiles.has('fading')&&faded.hold===300);
   // Deliver the worker notification for the first aborted load alone.
   // This releases the only network slot while other worker messages are delayed.
   const cancel=down.find(e=>e.type==='<cancel>');assert.ok(cancel);
   down.splice(down.indexOf(cancel),1);
   wa.receive({data:cancel});
   const inbound=up.find(e=>e.type==='<cancel>');assert.ok(inbound);
   up.splice(up.indexOf(inbound),1);g.receive({data:inbound});await spin();
   assert.deepEqual(starts.slice(0,2),['https://local.fake/active-old','https://local.fake/'+(patched?'shared':'queued-old')]);
   await pump();
   for(const f of pending.values())f();await spin();await pump();
   for(const f of pending.values())f();await spin();await pump();
   assert.equal(starts.filter(x=>x.endsWith('/shared')).length,1);
   assert.ok(starts.includes('https://local.fake/fade-parent'),'symbol-fade tile was lost');
   assert.deepEqual(completed,['overlap-new','fading']);
  }
  if(patched)assert.equal(leases.activeCount(),0,'leaked or unreleased main-thread consumer lease');
  if(requireFix)assert.ok(!starts.some(u=>/\/(?:queued-old|late-only|transform-gated)$/.test(u)),'already retired demand crossed the real actor and reached the fixture provider');
  return {mode,caseName,trace,starts,completed,rejected,active:leases.activeCount()};
 }finally{pool.dispose();m.remove();m2.remove();g.remove();wa.remove();d.window.close();dw.window.close();}
}
const results=[];
const cases=process.env.CACHE_ONLY==='1' ? ['cache-evict-after-worker-start','cache-transform-eviction','cache-reentry'] :
 ['retained-overlap-and-fade','late-envelope','removed-before-transform','retained-overzoom','reentrant-reload','cache-evict-after-worker-start','cache-transform-eviction','cache-reentry','two-map-shared-eviction','expiry-overlap-retain','expiry-overlap-dispose'];
for(const name of (process.env.CASE ? cases.filter(x=>x===process.env.CASE) : cases))results.push(await scenario(name));
assert.ok(results.length,'No matching fixture case');
console.log(JSON.stringify(results,null,2));
