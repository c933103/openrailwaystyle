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
