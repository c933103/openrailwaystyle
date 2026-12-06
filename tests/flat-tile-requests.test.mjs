import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createFlatTileRequests} from '../styles/flat-tile-requests.mjs';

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
