import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequestPool} from '../styles/request-pool.mjs';
const tick = () => new Promise(resolve => setImmediate(resolve));
const bytes = n => new Uint8Array([n]).buffer;
const ok = n => ({ok: true, status: 200, arrayBuffer: async () => bytes(n)});

test('a shorter, later origin cooldown wakes first and a full slot defers the next deadline', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const calls = [];
  let now = 0, release;
  const pool = createRequestPool({concurrency:1, now:()=>now, retries:[], fetcher:async url => {
    const {hostname,pathname} = new URL(url);
    calls.push([hostname, pathname]);
    if (pathname === '/pause') return {ok:false, status:503, headers:{get:()=>hostname==='a.test'?'5':'2'}};
    if (hostname === 'b.test') return new Promise(resolve=>{release=resolve;});
    return ok(5);
  }});
  const advance = async ms => { now+=ms; t.mock.timers.tick(ms); await tick(); };
  try {
    for (const host of ['a','b']) await assert.rejects(pool.get('https://'+host+'.test/pause'), {status:503});
    const slow = pool.get('https://a.test/tile'), fast = pool.get('https://b.test/tile');
    await advance(1999);
    assert.equal(calls.length,2);
    await advance(1);
    assert.deepEqual(calls[2], ['b.test','/tile']);
    await advance(3000);
    assert.equal(calls.length,3,'the transport still owns its slot');
    release(ok(2));
    assert.deepEqual(await fast,bytes(2));
    assert.deepEqual(await slow,bytes(5));
    assert.deepEqual(calls.slice(2),[['b.test','/tile'],['a.test','/tile']]);
  } finally { pool.dispose(); }
});

for (const header of ['120', 'Wed, 07 Oct 2026 00:02:00 GMT']) test(`Retry-After ${header} gates same-origin work even after the failed request exhausts its retries`, async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  let now = Date.parse('2026-10-07T00:00:00Z');
  const calls = [];
  const pool = createRequestPool({concurrency: 2, perOrigin: 1, timeout: 300000, retries: [], now: () => now,
    fetcher: async url => {
      calls.push(url);
      return url.endsWith('/busy') ? {ok: false, status: 429, headers: {get: () => header}} : ok(8);
    }});
  try {
    await assert.rejects(pool.get('https://rail.example/busy'), error => error.status === 429);
    const next = pool.get('https://rail.example/next');
    await pool.get('https://other.example/unaffected');
    now += 119999; t.mock.timers.tick(119999); await tick();
    assert.equal(calls.includes('https://rail.example/next'), false, 'a cooldown over a minute is not truncated');
    now += 1; t.mock.timers.tick(1); await tick();
    assert.deepEqual(await next, bytes(8));
    assert.deepEqual(calls, ['https://rail.example/busy', 'https://other.example/unaffected', 'https://rail.example/next']);
  } finally {pool.dispose();}
});

for (const cleanup of ['pending', 'throws', 'rejects']) for (const status of [429, 403])
  test(`HTTP ${status} keeps its policy when error-body cleanup ${cleanup}`, async t => {
    t.mock.timers.enable({apis: ['setTimeout']});
    let now = Date.parse('2026-11-07T00:00:00Z'), cancelled = 0;
    const calls = [];
    const pool = createRequestPool({concurrency: 2, perOrigin: 1, timeout: 300000,
      retries: status === 403 ? [1000] : [], now: () => now, fetcher: async url => {
        calls.push(url);
        return url.endsWith('/busy') ? {ok: false, status, headers: {get: () => '120'}, body: {cancel() {
          cancelled++;
          if (cleanup === 'throws') throw new Error('cleanup failed');
          return cleanup === 'rejects' ? Promise.reject(new Error('cleanup failed')) : new Promise(() => {});
        }}} : ok(8);
      }});
    let failure;
    const failed = pool.get('https://rail.example/busy').catch(error => { failure = error; });
    const next = pool.get('https://rail.example/next');
    // Attach a handler before assertions so disposal after a failed oracle
    // cannot turn this bounded negative control into an unhandled rejection.
    const nextResult = next.then(value => ({value}), error => ({error}));
    try {
      await pool.get('https://other.example/unaffected');
      await tick();
      assert.equal(failure?.status, status, 'HTTP policy is settled without waiting for body cleanup');
      assert.equal(cancelled, 1);
      assert.equal(pool.stats().retried, 0, 'terminal 403 and exhausted 429 are never retried');
      if (status === 429) {
        now += 119999; t.mock.timers.tick(119999); await tick();
        assert.equal(calls.includes('https://rail.example/next'), false, 'the complete provider pause survives cleanup');
        now += 1; t.mock.timers.tick(1); await tick();
      }
      assert.deepEqual((await nextResult).value, bytes(8));
      assert.deepEqual(calls, ['https://rail.example/busy', 'https://other.example/unaffected', 'https://rail.example/next']);
    } finally {pool.dispose(); await failed; await nextResult;}
  });

for (const [label,header,start,pause] of [
  ['asctime UTC','Wed Oct  7 00:02:00 2026','2026-10-07T00:00:00Z',120000],
  ['RFC850 rolling century','Sunday, 01-Jan-90 12:02:00 GMT','2090-01-01T12:00:00Z',120000],
  ['unknown weekday','Foo, 07 Oct 2026 00:02:00 GMT','2026-10-07T00:00:00Z',1000],
  ['inconsistent weekday','Thu, 07 Oct 2026 00:02:00 GMT','2026-10-07T00:00:00Z',1000],
  ['overflowed calendar day','Wed, 31 Feb 2027 12:02:00 GMT','2027-02-28T12:00:00Z',1000],
  ['non-HTTP date','2026-10-07T00:02:00Z','2026-10-07T00:00:00Z',1000],
  ['existing fractional seconds','120.5','2026-10-07T00:00:00Z',120500],
]) test(`request pool validates ${label} without changing origin scheduling`,async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const previousTZ=process.env.TZ;process.env.TZ='Asia/Tokyo';
  let now=Date.parse(start);const calls=[];
  const pool=createRequestPool({concurrency:2,perOrigin:1,retries:[],now:()=>now,fetcher:async url=>{
    calls.push(url);return url.endsWith('/busy')?{ok:false,status:429,headers:{get:()=>header}}:ok(8);
  }});
  let next;
  try {
    await assert.rejects(pool.get('https://rail.example/busy'),error=>error.status===429);
    next=pool.get('https://rail.example/next').then(value=>({value}),error=>({error}));
    await pool.get('https://other.example/unaffected');
    now+=pause-1;t.mock.timers.tick(pause-1);await tick();
    assert.equal(calls.includes('https://rail.example/next'),false,'wait through the complete expected pause');
    now+=1;t.mock.timers.tick(1);await tick();
    assert.equal(calls.includes('https://rail.example/next'),true,'release at the UTC deadline or normal malformed-header backoff');
    assert.deepEqual((await next).value,bytes(8));
    assert.equal(pool.stats().retried,0);
  } finally {
    pool.dispose();await next;
    if(previousTZ===undefined)delete process.env.TZ;else process.env.TZ=previousTZ;
  }
});

test('origin pause evidence and changes follow cooldown without issuing extra requests',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});let now=1000,changes=0,calls=0;
 const pool=createRequestPool({now:()=>now,retries:[],onChange:()=>changes++,fetcher:async()=>{
  calls++;return {ok:false,status:503,headers:{get:()=>null}};
 }});
 try{
  assert.equal(pool.originPaused('https://rail.example/track'),false);
  await assert.rejects(pool.get('https://rail.example/station'));
  assert.equal(pool.originPaused('https://rail.example/track'),true);
  assert.equal(pool.originPaused('https://other.example/track'),false);
  const before=changes;const pending=pool.get('https://rail.example/track').catch(error=>error);
  assert.ok(changes>before,'queued selected tile changes presentation');assert.equal(calls,1);
  now+=1000;t.mock.timers.tick(1000);await tick();await pending;
  assert.equal(calls,2,'only original requests run');
  now+=1000;assert.equal(pool.originPaused('https://rail.example/track'),false);
 }finally{pool.dispose();}
 assert.equal(pool.originPaused('https://rail.example/track'),false);
});
