import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createFlatTileRequests,isDeferredFlatTileSource} from '../styles/flat-tile-requests.mjs';

const tick = () => new Promise(resolve => setImmediate(resolve));
const tile = (x, ...wraps) => ({key:`2/${x}/1`,canonical:{z:2,x,y:1},
  copies:(wraps.length ? wraps : [0]).map(wrap => ({z:2,x,y:1,wrap}))});
const plans = (tiles, revision = 'public-v1') => new Map([['rail', {revision, tiles}]]);

function harness(concurrency,now) {
  const pending = [], released = [], frames = [];
  const queue = createFlatTileRequests({concurrency,now,
    load: request => new Promise((resolve,reject) => pending.push({...request,resolve,reject})),
    dispose: value => released.push(value),
    changed: () => frames.push(queue.snapshot()),
  });
  return {queue,pending,released,frames};
}

test('canonical loads coalesce and completed data uses the latest visible wraps', async () => {
  const {queue,pending,released,frames} = harness(3);
  queue.update(plans([tile(0,-1,0)]));
  queue.update(plans([tile(0,0,1),tile(1)]));
  await tick();
  assert.deepEqual(pending.map(r => r.canonical.x),[0,1]);
  const vector = {};
  pending[0].resolve({vector});
  await tick();
  assert.deepEqual(frames[0].frame.get('rail').map(({tile,vector:actual}) => [tile.wrap,actual]),[[0,vector],[1,vector]]);
  queue.update(plans([tile(0,-1)]));
  assert.ok(pending[1].controller.signal.aborted);
  assert.equal(queue.snapshot().frame.get('rail')[0].tile.wrap,-1);
  pending[1].resolve({vector:{}});
  await tick();
  assert.equal(released.length,1);
  assert.equal(frames.length,1);
  queue.close();
  queue.close();
  assert.equal(released.length,2);
});

test('revision changes and revocation invalidate pending, queued and ready tiles', async () => {
  const {queue,pending,released,frames} = harness(1);
  queue.update(plans([tile(0),tile(1)],'old-authorization'));
  await tick();
  queue.update(plans([tile(0),tile(2)],'new-authorization'));
  assert.ok(pending[0].controller.signal.aborted);
  assert.equal(pending.length,1);
  const obsolete = {image:{}};
  pending[0].resolve(obsolete);
  await tick();
  assert.deepEqual(released,[obsolete]);
  assert.equal(frames.length,0);
  assert.deepEqual(pending.map(r => [r.revision,r.canonical.x]),[['old-authorization',0],['new-authorization',0]]);
  const valid = {image:{}};
  pending[1].resolve(valid);
  await tick();
  assert.equal(queue.snapshot().frame.get('rail')[0].image, valid.image);
  queue.update(new Map());
  assert.ok(pending[2].controller.signal.aborted);
  assert.deepEqual(queue.snapshot().frame,new Map());
  pending[2].reject(new Error('late failure'));
  await tick();
  assert.deepEqual(released,[obsolete,valid]);
  assert.equal(frames.length,1);
  assert.deepEqual(queue.snapshot().errors,new Map());
});

test('a visible failure is reported but not retried each frame; reentry can retry', async () => {
  const {queue,pending} = harness(2);
  queue.update(plans([tile(0)]));
  await tick();
  const error = new Error('provider unavailable');
  pending[0].reject(error);
  await tick();
  assert.deepEqual(queue.snapshot().errors.get('rail'),[{tile:tile(0).canonical,error}]);
  assert.deepEqual(queue.snapshot().frame.get('rail'),[]);
  queue.update(plans([tile(0,1)]));
  assert.equal(pending.length,1);
  queue.update(new Map());
  queue.update(plans([tile(0,1)]));
  await tick();
  assert.equal(pending.length,2);
  queue.close();
});

test('same-turn revocation prevents a load and synchronous failures stay bounded', async () => {
  const requests = [];
  const queue = createFlatTileRequests({concurrency:1, load: ({source,canonical}) => {
    requests.push([source,canonical.x]);
    throw new Error('not available');
  }});
  queue.update(plans([tile(0)]));
  queue.update(new Map());
  await tick();
  assert.deepEqual(requests,[]);
  queue.update(plans([tile(0),tile(1),tile(2)]));
  await tick();
  assert.deepEqual(requests,[['rail',0],['rail',1],['rail',2]]);
  assert.equal(queue.snapshot().errors.get('rail').length,3);
  queue.close();
});

test('reconnect retries failed transport entries once without disturbing a ready or in-flight tile',async()=>{
  let now=1000;
  const requests=[];
  const queue=createFlatTileRequests({now:()=>now,load:req=>new Promise((resolve,reject)=>requests.push({...req,resolve,reject}))});
  queue.update(plans([tile(0),tile(1),tile(2)]));
  await tick();
  requests[0].resolve({vector:{}});requests[1].reject(new TypeError('NetworkError when attempting to fetch resource.'));
  await tick();
  assert.equal(queue.nextRetry(),6000);
  queue.retryFailed(false);
  assert.equal(requests.length,3);
  queue.retryFailed(true);queue.retryFailed(true);
  await tick();
  assert.deepEqual(requests.map(x=>x.canonical.x),[0,1,2,1]);
  assert.equal(queue.snapshot().errors.get('rail').length,1,'do not clear error while the retry is pending');
  assert.equal(queue.snapshot().frame.get('rail').length,1);
  assert.equal(requests[2].controller.signal.aborted,false);
  requests[3].reject(new TypeError('Failed to fetch'));await tick();
  assert.equal(queue.nextRetry(),16000);
  queue.retryFailed(true);await tick();assert.equal(requests.length,4);
  now=16000;queue.retryFailed(false);await tick();assert.equal(requests.length,5);
  requests[4].resolve({vector:{}});await tick();
  assert.equal(queue.snapshot().errors.has('rail'),false);
  queue.update(new Map());queue.retryFailed(true);await tick();
  assert.equal(requests.length,5);assert.equal(requests[2].controller.signal.aborted,true);queue.close();
});
test('retained retryable tile rechecks once without flicker, outranks nothing new, and retires per revision', async()=>{
  let time=0;
  const {queue,pending,released}=harness(1,()=>time);
  const partial={vector:{},atlasCoverage:'retryable-partial'},complete={vector:{},atlasCoverage:'complete'};
  queue.update(plans([tile(0)]));await tick();
  pending[0].resolve(partial);await tick();
  const drawn=()=>queue.snapshot().frame.get('rail');
  assert.equal(drawn()[0].vector,partial.vector);
  time=queue.nextRetry()-1;queue.retryFailed(true);await tick();
  assert.equal(pending.length,1,'reconnect cannot skip the partial cooldown');
  queue.update(plans([tile(0),tile(1),tile(2)]));await tick();
  time++;queue.retryFailed();await tick();
  assert.deepEqual(pending.map(r=>r.canonical.x),[0,1]);
  pending[1].resolve(complete);await tick();
  assert.deepEqual(pending.map(r=>r.canonical.x),[0,1,2],'fresh viewport demand goes first');
  pending[2].resolve({vector:{}});await tick();
  assert.deepEqual(pending.map(r=>r.canonical.x),[0,1,2,0]);
  assert.equal(drawn()[0].vector,partial.vector,'the recheck does not clear visible best-effort data');
  pending[3].resolve({vector:{},atlasCoverage:'partial'});await tick();
  assert.equal(drawn()[0].vector,partial.vector,'a second incomplete result does not replace the visible tile');
  assert.equal(queue.nextRetry(),Infinity);
  queue.retryFailed();await tick();assert.equal(pending.length,4);
  queue.update(plans([tile(3)]));await tick();
  assert.ok(released.includes(partial));
  queue.close();
});

test('retained derived footprint cannot delay newly visible primary tiles through a fractional zoom boundary', async () => {
  const {flatCamera}=await import('../styles/flat-camera.mjs');
  const {planFlatSourceTiles}=await import('../styles/flat-source-plan.mjs');
  const pending=[], releases=[];
  const queue=createFlatTileRequests({isAuxiliary:isDeferredFlatTileSource,
    load:request=>new Promise(resolve=>pending.push({...request,resolve})),
    dispose:value=>releases.push(value)});
  const count={type:'vector',minzoom:14,maxzoom:14,tiles:['atlastracks://{z}/{x}/{y}']};
  const raster={type:'raster',minzoom:0,maxzoom:19,tileSize:256,tiles:['https://fixture.invalid/{z}/{x}/{y}']};
  const plan=(revision,zoom)=>({revision,tiles:planFlatSourceTiles(flatCamera({
    center:[.011,-.011],zoom,width:1920,height:1080}),revision)});
  const before=plan(count,14.49), after=plan(count,14.51);
  assert.ok(before.tiles.length>8,'cold derived tiles can saturate the original eight slots');
  assert.deepEqual(before.tiles.map(t=>t.key),after.tiles.map(t=>t.key),'the same derived work survives zoom, rather than being cancelled');
  const rasterBefore=plan(raster,14.49),rasterAfter=plan(raster,14.51);
  assert.notEqual(rasterBefore.tiles[0].canonical.z,rasterAfter.tiles[0].canonical.z,'primary coverage crosses a zoom boundary');
  queue.update(new Map([['trackCounts',before]]));
  await tick();
  // A motion-sensitive protocol is now holding the derived loads open.
  // Keep those requests unresolved until after the primary starts.
  queue.update(new Map([['trackCounts',after],['basemap',rasterAfter]]));
  await tick();
  const firstDerived=pending.filter(r=>r.source==='trackCounts');
  const firstPrimary=pending.filter(r=>r.source==='basemap');
  assert.equal(firstPrimary.length,6,'primary raster starts without waiting for motion-gated derived loads');
  assert.equal(firstDerived.length,2,'motion-sensitive loads occupy at most two slots');
  assert.ok(firstDerived.every(r=>!r.controller.signal.aborted),'retained derived jobs are not restarted');
  assert.ok(pending.length<=8,'total decoding/request concurrency remains bounded');
  queue.update(new Map([['trackCounts',after]]));
  for(const r of pending.slice())r.resolve({atlasCoverage:'complete'});
  for(let i=0;i<before.tiles.length;i++){
    await tick();
    for(const r of pending.slice())r.resolve({atlasCoverage:'complete'});
  }
  await tick();
  assert.equal(queue.snapshot().frame.get('trackCounts').length,after.tiles.length,'all still-needed counts can finish after motion');
  assert.equal(new Set(pending.filter(r=>r.source==='trackCounts').map(r=>r.canonical.x+'/'+r.canonical.y)).size,after.tiles.length);
  assert.ok(releases.length>=firstPrimary.length,'late obsolete primary results are disposed');
  queue.close();
});

test('only explicitly derived templates are auxiliary, irrespective of layer ID',()=>{
  assert.equal(isDeferredFlatTileSource('different-name',{tiles:['atlastracks://{z}/{x}/{y}']}),true);
  assert.equal(isDeferredFlatTileSource('trackCounts',{tiles:['atlasrail://{z}/{x}/{y}']}),false);
  assert.equal(isDeferredFlatTileSource('trackCounts',{tiles:['atlastracks://{z}/{x}/{y}','https://fixture.invalid/{z}/{x}/{y}']}),false);
  assert.equal(isDeferredFlatTileSource('not-tiled',{}),false);
});

test('a retained Canvas speed check waits for its own cooldown and keeps prior bytes until a useful replacement',async()=>{
  for (const recover of [true,false,'retire','throw']) {
    let time=0,finish,calls=0;
    const {queue,pending}=harness(1,()=>time);
    const old={vector:{},speedRecheck:{delay:30000,ready:async()=>{
      ++calls;
      if(recover==='throw')throw new Error('unavailable');
      return new Promise(resolve=>{finish=resolve;});
    }}};
    const drawn=()=>queue.snapshot().frame.get('rail')[0].vector;
    queue.update(plans([tile(1)]));await tick();
    pending[0].resolve(old);await tick();
    assert.equal(queue.nextRetry(),30000);
    time=29999;queue.retryFailed();await tick();assert.equal(calls,0);
    time++;queue.retryFailed();await tick();assert.equal(calls,1);
    assert.equal(drawn(),old.vector);
    if(recover==='retire')queue.update(plans([]));
    finish?.(recover!==false);await tick();
    if(recover===true){
      assert.equal(pending.length,2);
      const checked={vector:{},atlasCoverage:'complete'};
      assert.equal(drawn(),old.vector);
      pending[1].resolve(checked);await tick();
      assert.equal(drawn(),checked.vector);
    }else{
      assert.equal(pending.length,1);
      if(recover!=='retire')assert.equal(drawn(),old.vector);
    }
    time+=60000;queue.retryFailed();await tick();
    assert.equal(queue.nextRetry(),Infinity);assert.equal(calls,1);
  }
});

test('same raster resolution variants retain visible bytes until success and retry failure', async () => {
  let now=0;
  const base={},r1={base,ratio:1},r2={base,ratio:2},requests=[],disposed=[];
  const queue=createFlatTileRequests({now:()=>now,concurrency:2,
    retainOnRevision:(_id,a,b)=>a.base===b.base,
    load:r=>new Promise((resolve,reject)=>requests.push({...r,resolve,reject})),
    dispose:v=>disposed.push(v)});
  const previous={image:{id:'1x'}},next={image:{id:'2x'}};
  queue.update(plans([tile(0)],r1));await tick();requests[0].resolve(previous);await tick();
  queue.update(plans([tile(0,0,1)],r2));await tick();
  assert.deepEqual(queue.snapshot().frame.get('rail').map(x=>x.image),[previous.image,previous.image]);
  assert.equal(disposed.length,0);
  const failure=new Error('Tile arrayBuffer returned 503');failure.status=503;
  requests[1].reject(failure);await tick();
  assert.equal(queue.snapshot().frame.get('rail')[0].image,previous.image);
  assert.equal(queue.snapshot().errors.get('rail')[0].error,failure);
  now=5000;queue.retryFailed();await tick();
  assert.equal(requests.length,3);
  requests[2].resolve(next);await tick();
  assert.deepEqual(queue.snapshot().frame.get('rail').map(x=>x.image),[next.image,next.image]);
  assert.equal(queue.snapshot().errors.size,0);
  assert.deepEqual(disposed,[previous]);
  queue.close();assert.deepEqual(disposed,[previous,next]);
});

test('reversing an in-flight raster resolution change restores the original exact variant',async()=>{
  const base={},r1={base,ratio:1},r2={base,ratio:2},requests=[],disposed=[];
  const queue=createFlatTileRequests({concurrency:2,
    retainOnRevision:(_id,a,b)=>a.base===b.base,
    load:r=>new Promise(resolve=>requests.push({...r,resolve})),
    dispose:v=>disposed.push(v)});
  const previous={image:{id:'1x'}},obsolete={image:{id:'2x'}};
  queue.update(plans([tile(0)],r1));await tick();requests[0].resolve(previous);await tick();
  queue.update(plans([tile(0),tile(1)],r2));await tick();
  queue.update(plans([tile(0)],r1));await tick();
  assert.equal(queue.snapshot().frame.get('rail')[0].image,previous.image);
  assert.ok(requests[1].controller.signal.aborted);
  assert.ok(requests[2].controller.signal.aborted);
  const late={image:{id:'outside'}};
  for(const r of requests.slice(1))r.resolve(r.canonical.x===0?obsolete:late);
  await tick();assert.equal(requests.length,3);
  assert.equal(queue.snapshot().frame.get('rail')[0].image,previous.image);
  assert.equal(disposed.length,2);assert.ok(disposed.includes(obsolete)&&disposed.includes(late));
  queue.close();assert.equal(disposed.filter(v=>v===previous).length,1);
});

test('a raster variant does not retain data when the base identity changes or the layer retires',async()=>{
  const a={base:{},ratio:1},b={base:{},ratio:2},requests=[],disposed=[];
  const queue=createFlatTileRequests({concurrency:2,
    retainOnRevision:(_id,previous,next)=>previous.base===next.base,
    load:r=>new Promise(resolve=>requests.push({...r,resolve})),
    dispose:v=>disposed.push(v)});
  const previous={image:{id:'revoked'}};
  queue.update(plans([tile(0)],a));await tick();requests[0].resolve(previous);await tick();
  queue.update(plans([tile(0)],b));await tick();
  assert.deepEqual(queue.snapshot().frame.get('rail'),[]);
  assert.deepEqual(disposed,[previous]);
  queue.update(new Map());assert.ok(requests[1].controller.signal.aborted);
  requests[1].resolve({image:{id:'late'}});await tick();
  assert.equal(disposed.length,2);assert.equal(queue.snapshot().frame.size,0);
  queue.close();
});
