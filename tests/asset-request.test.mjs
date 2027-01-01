import test from 'node:test';
import assert from 'node:assert/strict';
import {getEventListeners} from 'node:events';
import {createAssetCache, waitForSignal, withAssetDeadline} from '../styles/asset-request.mjs';

test('fast successes and errors release their deadline without a later abort', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const signals = [];
  assert.equal(await withAssetDeadline(20, signal => {
    signals.push(signal);
    return Promise.resolve('ready');
  }), 'ready');
  for (const fail of [() => { throw Error('early'); }, () => Promise.reject(Error('early'))]) {
    await assert.rejects(withAssetDeadline(20, signal => {
      signals.push(signal);
      return fail();
    }), /early/);
  }
  t.mock.timers.tick(40);
  assert.ok(signals.every(signal => !signal.aborted));
});

test('a consumer detaches on success, failure or cancellation and observes late errors', async () => {
  const controller = new AbortController(), {signal} = controller;
  assert.equal(await waitForSignal(Promise.resolve(1), signal), 1);
  assert.deepEqual(getEventListeners(signal, 'abort'), []);
  await assert.rejects(waitForSignal(Promise.reject(Error('failed')), signal), /failed/);
  assert.deepEqual(getEventListeners(signal, 'abort'), []);
  let fail;
  const stopped = waitForSignal(new Promise((_, reject) => { fail = reject; }), signal);
  controller.abort();
  await assert.rejects(stopped, {name:'AbortError'});
  assert.deepEqual(getEventListeners(signal, 'abort'), []);
  fail(Error('too late'));
  await assert.rejects(waitForSignal(Promise.reject(Error('also late')), signal), {name:'AbortError'});
});

test('asset cache applies recency to successes, shares pending reads and forgets failures', async () => {
  const read = createAssetCache(2);
  const calls = [];
  const get = key => read(key, async () => { calls.push(key); return key; });
  await get('a');
  await get('b');
  await get('a');
  await get('c');
  await get('a');
  await get('b');
  assert.deepEqual(calls, ['a','b','c','b']);
  const rejected = read('d', async () => { throw Error('interrupted'); });
  assert.equal(get('d'), rejected);
  await assert.rejects(rejected, /interrupted/);
  assert.equal(await get('d'), 'd');
  assert.deepEqual(calls, ['a','b','c','b','d']);
});

test('parent cancellation rejects stalled work and releases the timer and listener', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const parent = new AbortController();
  const {signal} = parent;
  const read = fn => withAssetDeadline(20000,fn,undefined,signal);
  assert.equal(await read(() => 7),7);
  await assert.rejects(read(() => {throw Error('early');}), /early/);
  assert.deepEqual(getEventListeners(signal,'abort'),[]);
  let started;
  const stop = assert.rejects(read(child => {
    started=child;
    return new Promise(()=>{});
  }),{name:'AbortError'});
  parent.abort();
  await stop;
  assert.equal(started.reason,signal.reason);
  assert.deepEqual(getEventListeners(signal,'abort'),[]);
  await assert.rejects(read(() => assert.fail('already cancelled')),{name:'AbortError'});
  t.mock.timers.tick(20000);
});

test('an abort from inside a synchronous read observes both failures and removes the listener', async () => {
  const parent = new AbortController();
  await assert.rejects(withAssetDeadline(20, child => {
    parent.abort();
    assert.equal(child.reason,parent.signal.reason);
    throw Error('reader also failed');
  },undefined,parent.signal),{name:'AbortError'});
  assert.deepEqual(getEventListeners(parent.signal,'abort'),[]);
});

test('shared assets release the global entry on local eviction and bound zero-weight entries',async()=>{
 const {createAssetBudget}=await import('../styles/asset-request.mjs');
 const budget=createAssetBudget(10,2),a=createAssetCache(1,{budget,weight:v=>v}),b=createAssetCache(9,{budget,weight:v=>v});
 let requests=0;const get=(cache,key,weight)=>cache(key,async()=>{requests++;return weight});
 await get(a,'a',4);await get(a,'b',3);assert.equal(budget.retainedBytes,3);assert.equal(budget.retainedEntries,1);
 await get(b,'c',0);await get(b,'d',0);assert.equal(budget.retainedEntries,2);assert.equal(budget.retainedBytes,0);
 await get(a,'b',3);assert.equal(requests,5);assert.equal(budget.retainedEntries,2);
});
