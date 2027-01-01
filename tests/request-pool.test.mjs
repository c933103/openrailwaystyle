import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequestPool} from '../styles/request-pool.mjs';
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => {resolve = yes; reject = no;}); return {promise, resolve, reject}; };
const bytes = n => new Uint8Array([n]).buffer;
const ok = n => ({ok: true, status: 200, arrayBuffer: async () => bytes(n), json: async () => ({n})});
const bad = status => ({ok: false, status, headers: {get: () => null}});

test('a request burst obeys global and per-origin limits without dropping requested tiles', async () => {
  const calls = [];
  const pool = createRequestPool({concurrency: 3, perOrigin: 2, retries: [], fetcher: (url, {signal}) => {
    const work = deferred(); calls.push({url, signal, ...work}); return work.promise;
  }});
  try {
    const pending = Array.from({length: 12}, (_, i) => pool.get(`https://${i < 8 ? 'rail' : 'fonts'}.example/${i}`));
    const done = Promise.all(pending);
    await tick();
    assert.equal(calls.length, 3); assert.equal(calls.filter(c => c.url.includes('rail.example')).length, 2);
    let released = 0;
    while (released < 12) {
      const batch = calls.slice(released); assert.ok(batch.length);
      for (const call of batch) { call.resolve(ok(released++)); }
      await tick();
      assert.ok(pool.stats().active <= 3);
    }
    assert.equal((await done).length, 12);
    assert.equal(pool.stats().peak, 3); assert.equal(pool.stats().started, 12);
    console.log('REQUEST_POOL_BURST', JSON.stringify(pool.stats()));
  } finally { pool.dispose(); }
});

test('concurrent readers share bytes; cancelling one does not cancel the other', async () => {
  let sent = 0, transportSignal;
  const work = deferred();
  const pool = createRequestPool({fetcher: (url, {signal}) => {sent++; transportSignal = signal; return work.promise;}});
  const a = new AbortController(), b = new AbortController();
  try {
    const first = pool.get('https://rail.example/7/1/1', a.signal);
    const second = pool.get('https://rail.example/7/1/1', b.signal);
    const cancelled = assert.rejects(first, {name: 'AbortError'});
    a.abort(); await cancelled;
    assert.equal(transportSignal.aborted, false);
    work.resolve(ok(7));
    assert.deepEqual(await second, bytes(7));
    assert.deepEqual(await pool.get('https://rail.example/7/1/1'), bytes(7));
    assert.equal(sent, 1); assert.equal(pool.stats().coalesced, 1); assert.equal(pool.stats().cacheHits, 1);
  } finally {pool.dispose();}
});

test('obsolete queued tiles are cancelled before any HTTP request', async () => {
  const first = deferred(), calls = [];
  const pool = createRequestPool({concurrency: 1, perOrigin: 1, fetcher: url => {calls.push(url); return calls.length === 1 ? first.promise : Promise.resolve(ok(2));}});
  const controller = new AbortController();
  try {
    const visible = pool.get('https://rail.example/visible');
    const obsolete = pool.get('https://rail.example/obsolete', controller.signal);
    const rejected = assert.rejects(obsolete, {name: 'AbortError'});
    controller.abort(); await rejected;
    first.resolve(ok(1)); await visible; await tick();
    assert.deepEqual(calls, ['https://rail.example/visible']);
  } finally {pool.dispose();}
});

test('foreground tiles go ahead of queued derived work; same-URL demand is promoted', async () => {
  const first = deferred(), calls = [];
  const pool = createRequestPool({concurrency: 1, perOrigin: 1, fetcher: url => {calls.push(url); return calls.length === 1 ? first.promise : Promise.resolve(ok(2));}});
  try {
    const requests = [pool.get('https://rail.example/start'), pool.get('https://rail.example/count', undefined, {priority: 2}),
      pool.get('https://rail.example/shared', undefined, {priority: 2}), pool.get('https://rail.example/shared')];
    first.resolve(ok(1)); await Promise.all(requests);
    assert.deepEqual(calls.map(c => c.split('/').at(-1)), ['start', 'shared', 'count']);
  } finally {pool.dispose();}
});

test('saturated queues keep age, FIFO ties and live reader priority across a pan', async () => {
  const calls = [], active = deferred();
  let now = 0;
  const pool = createRequestPool({concurrency: 2, perOrigin: 1, now: () => now, fetcher: url => {
    calls.push(new URL(url).pathname);
    return calls.length === 1 ? active.promise : Promise.resolve(ok(1));
  }});
  const url = name => 'https://rail.example/' + name;
  try {
    const requests = [pool.get(url('active')), pool.get(url('old'), undefined, {priority: 2})];
    now = 10000;
    requests.push(pool.get(url('derived'), undefined, {priority: 2}));
    const left = new AbortController();
    const cancelled = assert.rejects(pool.get(url('derived'), left.signal), {name:'AbortError'});
    requests.push(pool.get(url('visible-1')), pool.get(url('visible-2')));
    left.abort();
    await cancelled;
    await pool.get('https://glyph.example/free');
    assert.deepEqual(calls, ['/active','/free']);
    active.resolve(ok(0));
    await Promise.all(requests);
    assert.deepEqual(calls, ['/active','/free','/old','/visible-1','/visible-2','/derived']);
    assert.equal(pool.stats().queued, 0);
    assert.equal(pool.stats().peak, 2);
  } finally { pool.dispose(); }
});

test('cancelling an active read and queued burst leaves a replacement for the same URL live', async () => {
  const sent = [];
  const pool = createRequestPool({concurrency: 1, retries: [], fetcher: (url, {signal}) => {
    sent.push({url,signal});
    return sent.length === 1 ? new Promise(() => {}) : Promise.resolve(ok(8));
  }});
  try {
    const address = i => 'https://rail.example/' + i;
    const controllers = Array.from({length: 100}, () => new AbortController());
    const gone = controllers.map((c,i) => assert.rejects(pool.get(address(i), c.signal), {name:'AbortError'}));
    for (const c of controllers) c.abort();
    const replacement = pool.get(address(0));
    await Promise.all(gone);
    assert.deepEqual(await replacement, bytes(8));
    assert.deepEqual(sent.map(c=>[c.url,c.signal.aborted]), [[address(0),true],[address(0),false]]);
    assert.equal(pool.stats().cancelled, controllers.length);
  } finally { pool.dispose(); }
});

for (const status of [408, 429, 503, 520]) test(`HTTP ${status} is retried once; only recovered bytes are cached`, async () => {
  let count = 0;
  const pool = createRequestPool({retries: [0], fetcher: async () => ++count === 1 ? bad(status) : ok(9)});
  try {
    assert.deepEqual(await pool.get('https://rail.example/tile'), bytes(9));
    assert.deepEqual(await pool.get('https://rail.example/tile'), bytes(9));
    assert.equal(count, 2); assert.equal(pool.stats().retried, 1);
  } finally {pool.dispose();}
});

for (const status of [403, 404]) test(`HTTP ${status} is not retried or cached as an empty tile`, async () => {
  let count = 0;
  const pool = createRequestPool({retries: [0], fetcher: async () => {count++; return bad(status);}});
  try {
    await assert.rejects(pool.get('https://rail.example/tile'), error => error.status === status);
    await assert.rejects(pool.get('https://rail.example/tile'), error => error.status === status);
    assert.equal(count, 2); assert.equal(pool.stats().retried, 0);
  } finally {pool.dispose();}
});

test('invalid successful bytes are retried and only validated bytes enter the cache', async () => {
  let count = 0;
  const pool = createRequestPool({retries: [0], fetcher: async () => ok(++count === 1 ? 1 : 9)});
  const validate = data => new Uint8Array(data)[0] === 9;
  try {
    assert.deepEqual(await pool.get('https://rail.example/tile', undefined, {validate}), bytes(9));
    assert.deepEqual(await pool.get('https://rail.example/tile', undefined, {validate}), bytes(9));
    assert.equal(count, 2);
    assert.equal(pool.stats().retried, 1);
    assert.equal(pool.stats().cacheHits, 1);
  } finally {pool.dispose();}
});

test('repeated validation failure remains an error and is never cached', async () => {
  let count = 0;
  const pool = createRequestPool({retries: [0], fetcher: async () => {count++; return ok(1);}});
  try {
    const validate = () => false;
    await assert.rejects(pool.get('https://rail.example/tile', undefined, {validate}), {name: 'ProviderDataError'});
    await assert.rejects(pool.get('https://rail.example/tile', undefined, {validate}), {name: 'ProviderDataError'});
    assert.equal(count, 4, 'each caller gets its own initial attempt and retry');
  } finally {pool.dispose();}
});

test('a hung body times out; its late result cannot poison the successful retry', async () => {
  const oldBody = deferred(); let count = 0;
  const pool = createRequestPool({timeout: 15, retries: [0], fetcher: async () => ++count === 1
    ? {ok: true, arrayBuffer: () => oldBody.promise} : ok(2)});
  try {
    assert.deepEqual(await pool.get('https://rail.example/tile'), bytes(2));
    oldBody.resolve(bytes(1)); await tick();
    assert.deepEqual(await pool.get('https://rail.example/tile'), bytes(2));
    assert.equal(count, 2);
  } finally {pool.dispose();}
});

test('queue waiting does not spend the transport timeout', async () => {
  const start = deferred();
  const pool = createRequestPool({concurrency: 1, timeout: 25, retries: [], fetcher: url => url.endsWith('start') ? start.promise : Promise.resolve(ok(3))});
  try {
    const first = pool.get('https://rail.example/start');
    const second = pool.get('https://rail.example/next');
    const timeout = assert.rejects(first, {name: 'TimeoutError'});
    await timeout;
    assert.deepEqual(await second, bytes(3));
  } finally {pool.dispose();}
});

test('JSON and binary reads cannot collide; invalid JSON and disposal remain failures', async () => {
  const pool = createRequestPool({retries: [], fetcher: async url => url.endsWith('bad')
    ? {ok: true, json: async () => {throw new SyntaxError('Invalid JSON');}} : ok(4)});
  assert.deepEqual(await pool.get('https://rail.example/x', undefined, {json: true}), {n: 4});
  assert.deepEqual(await pool.get('https://rail.example/x'), bytes(4));
  await assert.rejects(pool.get('https://rail.example/bad', undefined, {json: true}), SyntaxError);
  pool.dispose(); await assert.rejects(pool.get('https://rail.example/x'), {name: 'AbortError'});
});

test('canonical handoff pins only an active transport; aborts when last owner departs',async()=>{
  const gate={};
  let starts=0,aborts=0;
  const pool=createRequestPool({retries:[],fetcher:(url,{signal})=>{
    starts++;
    return new Promise((resolve,reject)=>{
      gate.respond=()=>resolve(new Response(new Uint8Array([42])));
      signal.addEventListener('abort',()=>{aborts++;reject(signal.reason);},{once:true});
    });
  }});
  const address='https://fixture.test/track/9/1/2';
  assert.equal(pool.retainActive(address),undefined);
  assert.equal(starts,0);
  const old=new AbortController(),oldReader=pool.get(address,old.signal);
  const hold=pool.retainActive(address);
  assert.equal(typeof hold,'function');
  old.abort();
  await assert.rejects(oldReader,{name:'AbortError'});
  assert.equal(aborts,0);
  const next=pool.get(address);
  hold();
  gate.respond();
  assert.deepEqual([...new Uint8Array(await next)],[42]);
  assert.equal(starts,1);
  const current=new AbortController(),awayAddress=address+'?away';
  const interrupted=pool.get(awayAddress,current.signal),drop=pool.retainActive(awayAddress);
  current.abort();
  await assert.rejects(interrupted,{name:'AbortError'});
  assert.equal(aborts,0);
  drop();drop();
  assert.equal(aborts,1,'abandon the transport if the replacement leaves before joining');
  pool.dispose();
});

test('optional retained evidence can only inspect resident bytes and never restarts a provider read',async()=>{
  const {ByteCache}=await import('../styles/byte-cache.mjs');
  let calls=0;
  const pool=createRequestPool({cache:new ByteCache({maxEntries:1}),fetcher:async()=>ok(++calls)});
  const first='https://tiles.example/old',other='https://tiles.example/new';
  const signal=new AbortController().signal;
  assert.equal(pool.cachedBytes(first),undefined);
  await pool.get(first,signal,{json:true});
  assert.equal(pool.cachedBytes(first),undefined);
  const firstBytes=await pool.get(first,signal);
  assert.equal(pool.cachedBytes(first),firstBytes);
  await pool.get(other,signal);
  assert.equal(pool.cachedBytes(first),undefined);
  assert.equal(calls,3);
  pool.dispose();
  assert.equal(pool.cachedBytes(other),undefined);
});

test('motion at admission pauses queued and retrying optional work, not a foreground join', async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const calls=[],start=deferred();let moving=false;
  const addr=key=>'https://fixture.invalid/'+key;
  const pool=createRequestPool({concurrency:1,timeout:50,retries:[10],
    defer:priority=>priority===2&&moving,
    fetcher:async url=>{
      const name=url.split('/').at(-1);calls.push(name);
      if(name==='occupied')return start.promise;
      if(name==='retry'&&calls.filter(x=>x===name).length===1)return bad(500);
      return ok(42);
    }});
  t.after(()=>pool.dispose());
  const read=(key,who)=>pool.get(addr(key),who?.signal,{priority:2});
  const first=read('occupied'),late=read('late'),join=read('shared');
  const gone=new AbortController(),fg=new AbortController();
  const drop=assert.rejects(read('gone',gone),{name:'AbortError'});
  const demote=assert.rejects(pool.get(addr('late'),fg.signal),{name:'AbortError'});
  moving=true;fg.abort();await demote;
  start.resolve(ok(1));await first;await tick();
  t.mock.timers.tick(12000);await tick();
  assert.deepEqual(calls,['occupied'],'age cannot promote queued work past a current drag');
  assert.equal(pool.stats().active,0);
  const visible=pool.get(addr('shared'));
  await Promise.all([join,visible]);await read('shared');
  assert.deepEqual(calls,['occupied','shared'],'foreground admission should serve both readers');
  gone.abort();await drop;moving=false;t.mock.timers.tick(120);await late;
  const retry=read('retry');await tick();moving=true;t.mock.timers.tick(20);await tick();
  assert.deepEqual(calls,['occupied','shared','late','retry']);
  moving=false;t.mock.timers.tick(120);await retry;
  assert.deepEqual(calls,['occupied','shared','late','retry','retry']);
});
