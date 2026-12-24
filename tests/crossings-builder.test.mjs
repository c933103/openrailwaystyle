import * as requestPurpose from '../scripts/overpass-purpose.mjs';
import * as crossingRequest from '../scripts/crossing-request.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import vm from 'node:vm';
import * as crossings from '../scripts/crossing-data.mjs';
import * as checkpoint from '../scripts/crossing-checkpoint.mjs';

const source = await readFile(new URL('../scripts/build-crossings.mjs', import.meta.url), 'utf8');
// The builder's clock, fixed: its run time (startedAt, an hour earlier) pins
// every request, so the expected queries carry that time.
const NOW = Date.parse('2026-11-01T06:00:00Z'), AT = '2026-11-01T05:00:00Z';
class FixedDate extends Date { constructor(...args) { super(...(args.length ? args : [NOW])); } static now() { return NOW; } }
const regions = crossings.startRegions();
const parent = regions[0].box;
const parentQuery = crossings.regionQuery(parent, AT);
const otherQueries = regions.slice(1).map(({box}) => crossings.regionQuery(box, AT));
const empty = `1${crossings.SEP}${crossings.SEP}${crossings.SEP}minor\n2${crossings.SEP}${crossings.SEP}${crossings.SEP}end\n`;
const response = (status, body) => new Response(body, {status});
// The capacity wording is the diagnostic in job 116771211885, run 38837959156.
// The short fixture is not represented as a complete archived provider body.
const capacity = '# 502 Gateway Timeout\nThis Overpass API server is currently at capacity. All query workers are busy and the request queue is full.';
const html = detail => `<html><head><title>OSM3S Response</title></head><body><p>${detail}</p></body></html>`;

// Execute the actual entrypoint and its real query/parser/region functions.
// Fetch has no network implementation; time is recorded rather than waited.
// Small complete fixtures intentionally stop at the existing 900,000-row guard,
// so these acquisition tests cannot replace or publish a snapshot.
async function run(reply, {byteLimit, dynamicClock = false, earlyWake = 0} = {}) {
  const calls = [], callsAt = [], sleeps = [], warnings = [], filesystem = [];
  let elapsed = 0, wallShift = 0;
  class MovingDate extends Date { constructor(...args) { super(...(args.length ? args : [NOW + elapsed + wallShift])); } static now() { return NOW + elapsed + wallShift; } }
  const ClockDate = dynamicClock ? MovingDate : FixedDate;
  const clock = {advance(bodyMs, shift) { elapsed += bodyMs; wallShift += shift; }};
  const forbid = name => async (...args) => {
    filesystem.push({name, args});
    throw new Error(`Unexpected fixture filesystem call: ${name}`);
  };
  const context = vm.createContext({
    process:{env:{OVERPASS_URL:'https://overpass.fixture.invalid/api/interpreter'}},
    URL, URLSearchParams, Date:ClockDate, performance:{now:()=>elapsed},
    Buffer,
    AbortSignal:{timeout:ms => { assert.equal(ms, 240000); return undefined; }},
    setTimeout:(callback, ms) => {
      sleeps.push(ms); const early = ms ? Math.min(ms, earlyWake) : 0;
      if (ms) earlyWake = 0; elapsed += ms - early; callback();
    },
    console:{log:() => {}, warn:(...args) => warnings.push(args.join(' '))},
    fetch:async (url, options) => {
      assert.equal(url, 'https://overpass.fixture.invalid/api/interpreter');
      assert.equal(options.method, 'POST');
      assert.equal(options.headers['User-Agent'], 'OpenRailwayAtlas-crossings/1.0 (+https://github.com/c933103/openrailwaystyle)');
      const query = options.body.get('data');
      calls.push(query); callsAt.push(elapsed);
      assert.ok(calls.length <= 50, 'unexpected fixture request loop');
      return reply(query, calls.length, clock);
    },
  });
  const dependencies = {
    'node:path': {join},
    'node:fs/promises':Object.fromEntries(['mkdir', 'readFile', 'writeFile', 'rm'].map(name => [name, forbid(name)])),
    'node:zlib':{gzipSync:() => assert.fail('unexpected compression'), gunzipSync:() => assert.fail('unexpected decompression')},
    './crossing-request.mjs': {...crossingRequest, crossingResponseText: (response, usage) => crossingRequest.crossingResponseText(response, usage, byteLimit), crossingRetryDelay: (attempt, header, at) => crossingRequest.crossingRetryDelay(attempt, header, at ?? ClockDate.now())}, './crossing-data.mjs':crossings,
    './crossing-checkpoint.mjs':checkpoint, './overpass-purpose.mjs':requestPurpose,
  };
  const module = new vm.SourceTextModule(source, {
    context, initializeImportMeta:meta => { meta.url = 'file:///fixture/scripts/build-crossings.mjs'; },
  });
  await module.link(specifier => {
    const values = dependencies[specifier];
    assert.ok(values, `unexpected import ${specifier}`);
    return new vm.SyntheticModule(Object.keys(values), function() {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    }, {context});
  });
  let error;
  try { await module.evaluate(); } catch (caught) { error = caught; }
  assert.deepEqual(filesystem, [], 'failed or undersized acquisition cannot touch the saved snapshot');
  return {calls, callsAt, sleeps, warnings, error};
}

function checkAcquired(result, firstQueries, firstSleeps) {
  assert.match(result.error?.message || '', /^Suspiciously few crossings worldwide: 0$/);
  assert.deepEqual(result.calls, [...firstQueries, ...otherQueries]);
  assert.deepEqual(result.sleeps, [...firstSleeps, ...otherQueries.map(() => 10000)]);
}

test('capacity Gateway Timeout retries the same query rather than subdividing', async () => {
  const result = await run((_query, count) => response(count === 1 ? 502 : 200, count === 1 ? capacity : empty));
  checkAcquired(result, [parentQuery, parentQuery], [0, 60000]);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /HTTP 502: # 502 Gateway Timeout/);
});

for (const [name, detail] of [
  ['capacity', 'This Overpass API server is currently at capacity.'],
  ['workers', 'All query workers are busy.'],
  ['queue', 'The request queue is full.'],
  ['case and whitespace', 'THE REQUEST\nQUEUE IS FULL.'],
  ['beyond the log excerpt', `${'Synthetic provider preamble. '.repeat(15)}The request queue is full.`],
]) {
  test(`HTTP 504 ${name} diagnostic takes precedence over Gateway Timeout`, async () => {
    const body = html(`Gateway Timeout. ${detail}`);
    const result = await run((_query, count) => response(count === 1 ? 504 : 200, count === 1 ? body : empty));
    checkAcquired(result, [parentQuery, parentQuery], [0, 60000]);
    assert.ok(result.warnings[0].length <= parent.join(',').length + 1 + 210);
    if (name === 'beyond the log excerpt') assert.doesNotMatch(result.warnings[0], /queue is full/);
  });
}

test('mixed Dispatcher, generic 502 and capacity failures keep the same region and growing delays', async () => {
  const replies = [
    response(504, html('runtime error: open64: 0 Success /osm3s_osm_base Dispatcher_Client::request_read_and_idx::timeout.')),
    response(502, html('502 Bad Gateway nginx/1.22.1')),
    response(502, capacity),
  ];
  const result = await run((_query, count) => replies[count - 1] || response(200, empty));
  checkAcquired(result, Array(4).fill(parentQuery), [0, 60000, 120000, 180000]);
});

for (const [name, status, body] of [
  ['persistent capacity', 502, capacity],
  ['persistent queue full', 504, html('Gateway Timeout. The request queue is full.')],
  ['rate limit', 429, 'Gateway Timeout'],
  ['service unavailable', 503, 'Gateway Timeout'],
  ['generic gateway failure', 502, 'Bad Gateway'],
  ['generic gateway timeout', 504, 'Gateway Timeout'],
  ['not acceptable rate limit', 406, 'Rate limited'],
]) {
  test(`${name} is bounded at five attempts without subdivision or publication`, async () => {
    const result = await run(() => response(status, body));
    assert.match(result.error?.message || '', /^Overpass stayed unavailable for region /);
    assert.deepEqual(result.calls, Array(5).fill(parentQuery));
    assert.deepEqual(result.sleeps, [0, 60000, 120000, 180000, 240000]);
    assert.equal(result.warnings.length, 5);
  });
}

for (const [name, status, body] of [
  ['executed-query HTTP timeout', 504, html('runtime error: Query timed out in "query" at line 1 after 181 seconds.')],
  ['executed-query error page', 200, html('runtime error: Query timed out in "query" at line 1 after 181 seconds.')],
  ['query memory exhaustion', 200, html('runtime error: Query run out of memory using about 2048 MB of RAM.')],
  ['truncated CSV', 200, `1${crossings.SEP}${crossings.SEP}${crossings.SEP}minor\n`],
]) {
  test(`${name} retains bounded spatial subdivision`, async () => {
    const result = await run((_query, count) => response(count === 1 ? status : 200, count === 1 ? body : empty));
    const childQueries = crossings.quarters(parent).map(box => crossings.regionQuery(box, AT));
    checkAcquired(result, [parentQuery, ...childQueries], [0, 10000, 10000, 10000, 10000]);
  });
}

test('repeated genuine query timeout still stops at the existing depth-five limit', async () => {
  const result = await run(() => response(504, html('runtime error: Query timed out in "query" after 181 seconds.')));
  const expected = [];
  let box = parent;
  for (let depth = 0; depth <= 5; depth++) {
    expected.push(crossings.regionQuery(box, AT));
    box = crossings.quarters(box)[0];
  }
  assert.match(result.error?.message || '', /^Could not fetch region /);
  assert.deepEqual(result.calls, expected);
  assert.deepEqual(result.sleeps, [0, 10000, 10000, 10000, 10000, 10000]);
});

test('transport failure retries are bounded without spatial subdivision', async () => {
  const result = await run(() => { throw new TypeError('fetch failed'); });
  assert.match(result.error?.message || '', /^Overpass stayed unavailable for region /);
  assert.deepEqual(result.calls, Array(5).fill(parentQuery));
  assert.deepEqual(result.sleeps, [0, 60000, 120000, 180000, 240000]);
});

test('client timeout retries the same query without spatial subdivision', async () => {
  const result = await run((_query, count) => {
    if (count === 1) throw new Error('The operation was aborted due to timeout');
    return response(200, empty);
  });
  checkAcquired(result, [parentQuery, parentQuery], [0, 60000]);
});

test('download budget is checked before overload retry and accumulates failed responses', async () => {
  const result = await run(() => response(502, capacity), {byteLimit: Buffer.byteLength(capacity) * 2 - 1});
  assert.match(result.error?.message || '', /^Download budget exceeded$/);
  assert.deepEqual(result.calls, [parentQuery, parentQuery]);
  assert.deepEqual(result.sleeps, [0, 60000]);
});

for (const status of [400, 401, 403, 404]) {
  test(`HTTP ${status} stops after one request without subdivision`, async () => {
    const result = await run(() => response(status, 'request refused'));
    assert.match(result.error?.message || '', new RegExp(`^HTTP ${status}:`));
    assert.deepEqual(result.calls, [parentQuery]);
    assert.deepEqual(result.sleeps, [0]);
  });
}

test('success cannot bypass the accumulated download budget', async () => {
  const result = await run(() => response(200, empty), {byteLimit: Buffer.byteLength(empty) * 2 - 1});
  assert.match(result.error?.message || '', /^Download budget exceeded$/);
  assert.deepEqual(result.calls, [parentQuery, otherQueries[0]]);
});

for (const header of ['600', 'Sun, 01 Nov 2026 06:10:00 GMT']) {
  test(`Retry-After ${header} is honoured before retrying`, async () => {
    const result = await run((_query, count) => count === 1
      ? new Response('busy', {status: 429, headers: {'Retry-After': header}}) : response(200, empty));
    checkAcquired(result, [parentQuery, parentQuery], [0, 600000]);
  });
}

test('long Retry-After stops this run rather than shortening the provider wait', async () => {
  const result = await run(() => new Response('busy', {status: 503, headers: {'Retry-After': '1800'}}));
  assert.match(result.error?.message || '', /Retry-After exceeds/);
  assert.deepEqual(result.calls, [parentQuery]);
});


test('Retry-After also applies before an allowed query-size subdivision', async () => {
  const result = await run((_query, count) => count === 1
    ? new Response('runtime error: Query timed out', {status: 504, headers: {'Retry-After': '600'}}) : response(200, empty));
  checkAcquired(result, [parentQuery, ...crossings.quarters(parent).map(box => crossings.regionQuery(box, AT))], [0, 600000, 10000, 10000, 10000]);
});

for (const header of ['600', 'Sun, 01 Nov 2026 06:10:00 GMT']) test(`successful crossing region preserves Retry-After ${header} for the next region`, async () => {
  const result = await run((_query, count) => count === 1
    ? new Response(empty, {headers: {'Retry-After': header}}) : response(200, empty));
  assert.match(result.error?.message || '', /^Suspiciously few crossings worldwide: 0$/);
  assert.deepEqual(result.calls, [parentQuery, ...otherQueries]);
  assert.deepEqual(result.sleeps, [0, 600000, ...otherQueries.slice(1).map(() => 10000)]);
});
for (const header of ['901', '9999999999999999999999999999999999999999']) test(`successful crossing region with long pause ${header} cannot issue a later request`, async () => {
  const result = await run(() => new Response(empty, {headers: {'Retry-After': header}}));
  assert.match(result.error?.message || '', /Retry-After exceeds/);
  assert.deepEqual(result.calls, [parentQuery]);
});
test('successful crossing body with exact 15-minute pause defers, rather than stops, the next region', async () => {
  const result = await run((_query, count) => count === 1
    ? new Response(empty, {headers: {'Retry-After': '900'}}) : response(200, empty));
  assert.deepEqual(result.calls, [parentQuery, ...otherQueries]);
  assert.equal(result.sleeps[1], 900000);
});

for(const header of ['Tue, 31 Nov 2026 06:00:00 GMT','Foo, 01 Nov 2026 06:10:00 GMT']) {
 for(const status of [200,503])test(`malformed crossing date does not defer HTTP ${status}: ${header}`,async()=>{
  const result=await run((_query,count)=>count===1?new Response(status===200?empty:'busy',{status,headers:{'Retry-After':header}}):response(200,empty));
  checkAcquired(result,status===200?[parentQuery]:[parentQuery,parentQuery],status===200?[0]:[0,60000]);
 });
}


for (const [name,mode,header,bodyMs,wallShift,earlyWake,expected] of [
  ['forward wall correction','success','120',0,3600000,0,120000],
  ['backward wall correction','success','120',0,-3600000,0,120000],
  ['HTTP-date error with forward correction','error','Sun, 01 Nov 2026 06:02:00 GMT',0,3600000,0,120000],
  ['HTTP-date error with backward correction','error','Sun, 01 Nov 2026 06:02:00 GMT',0,-3600000,0,120000],
  ['body failure keeps deadline and normal backoff','body','Sun, 01 Nov 2026 06:02:00 GMT',80000,3600000,0,140000],
  ['subdivision retains header deadline','split','Sun, 01 Nov 2026 06:02:00 GMT',80000,3600000,0,120000],
  ['body time consumes the provider pause','success','120',80000,0,0,120000],
  ['early timer wake is checked again','success','120',0,0,10000,120000],
]) test(`crossing provider pause uses elapsed time: ${name}`,async()=>{
  const result=await run((_query,count,clock)=>{
    if(count!==1)return response(200,empty);
    const first=new Response(mode==='error'?'busy':mode==='split'?'runtime error: Query timed out':empty,
      {status:mode==='error'?429:mode==='split'?504:200,headers:{'Retry-After':header}});
    const original=first.body.getReader.bind(first.body);
    first.body.getReader=()=>{const reader=original();let began=false;return {
      read:async()=>{if(!began){began=true;clock.advance(bodyMs,wallShift);if(mode==='body')throw new Error('body reset');}return reader.read();},
      cancel:()=>reader.cancel(),releaseLock:()=>reader.releaseLock(),
    };};
    return first;
  },{dynamicClock:true,earlyWake});
  assert.match(result.error?.message||'',/^Suspiciously few crossings worldwide: 0$/);
  assert.equal(result.callsAt[1],expected,'next request respects the original header deadline and normal backoff');
  assert.equal(result.calls[1],mode==='split'?crossings.regionQuery(crossings.quarters(parent)[0],AT):mode==='success'?otherQueries[0]:parentQuery);
});
