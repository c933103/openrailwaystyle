import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {encodeBundle, decodeBundle, bundleKey, createBundleReader, BUNDLE_FORMAT} from '../styles/tile-bundles.mjs';

const bytes = (...values) => new Uint8Array(values);

test('a bundle holds its tiles, shares identical ones and rejects damaged data', () => {
  const tiles = [['10/544/380', bytes(1, 2, 3)], ['10/545/380', bytes(1, 2, 3)], ['11/1090/761', bytes(9)], ['12/2180/1522', bytes()]];
  const packed = encodeBundle(tiles);
  const unpacked = decodeBundle(packed);
  assert.deepEqual([...unpacked].map(([key, data]) => [key, [...data]]), tiles.map(([key, data]) => [key, [...data]]));
  const header = new DataView(packed.buffer).getUint32(4, true);
  assert.equal(packed.length - 8 - header, 4, 'the two identical tiles share three bytes');
  assert.throws(() => decodeBundle(bytes(1, 2, 3, 4, 0, 0, 0, 0)), /Not a tile bundle/);
  assert.throws(() => decodeBundle(packed.subarray(0, packed.length - 2)), /Truncated/);
});

test('bundle keys are the tile at the bundle zoom; coarser tiles have none', () => {
  assert.equal(bundleKey(10, 545, 381, 8), '136/95');
  assert.equal(bundleKey(12, 2183, 1527, 8), '136/95');
  assert.equal(bundleKey(8, 136, 95, 8), '136/95');
  assert.equal(bundleKey(7, 68, 47, 8), null);
});

function server(files) {
  const requests = [];
  const fetcher = async (url, init = {}) => {
    requests.push(url.replace('https://atlas.example/data/heritage/', ''));
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const body = files[url.replace('https://atlas.example/data/heritage/', '')];
    if (body === undefined) return {ok: false, status: 404};
    return {ok: true, status: 200, json: async () => body, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)};
  };
  return {fetcher, requests};
}
const root = 'https://atlas.example/data/heritage/';
const gunzip = async data => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()).buffer;

test('tiles of one bundle come from one request, shared by concurrent tiles', async () => {
  const bundle = gzipSync(encodeBundle([['10/544/380', bytes(1)], ['10/545/381', bytes(2)], ['12/2180/1522', bytes(3)]]));
  const {fetcher, requests} = server({'index.json': {format: BUNDLE_FORMAT, zoom: 8, bundles: ['136/95']}, '8/136/95.bundle.gz': bundle});
  const reader = createBundleReader({root, fetcher, decompress: gunzip});
  const [a, b] = await Promise.all([reader.tile(10, 544, 380), reader.tile(10, 545, 381)]);
  assert.deepEqual([...new Uint8Array(a)], [1]);
  assert.deepEqual([...new Uint8Array(b)], [2]);
  assert.deepEqual([...new Uint8Array(await reader.tile(12, 2180, 1522))], [3]);
  assert.equal(await reader.tile(10, 546, 380), null, 'a tile the bundle lacks');
  assert.equal(await reader.tile(10, 600, 380), null, 'a bundle the index lacks is not requested');
  assert.deepEqual(requests, ['index.json', '8/136/95.bundle.gz']);
  const first = await reader.tile(10, 544, 380);
  new Uint8Array(first)[0] = 99;
  assert.deepEqual([...new Uint8Array(await reader.tile(10, 544, 380))], [1], 'each tile gets its own copy');
});

test('one cancelled tile does not cancel the bundle other tiles wait for', async () => {
  const bundle = gzipSync(encodeBundle([['10/544/380', bytes(1)], ['10/545/381', bytes(2)]]));
  const {fetcher} = server({'index.json': {zoom: 8, bundles: ['136/95']}, '8/136/95.bundle.gz': bundle});
  const reader = createBundleReader({root, fetcher, decompress: gunzip});
  const cancelled = new AbortController();
  const gone = reader.tile(10, 544, 380, cancelled.signal);
  cancelled.abort();
  const kept = reader.tile(10, 545, 381, new AbortController().signal);
  await assert.rejects(gone, {name: 'AbortError'});
  assert.deepEqual([...new Uint8Array(await kept)], [2]);
});

test('a failed index or bundle is requested again; old bundles are dropped beyond the limit', async () => {
  const files = {'index.json': undefined};
  const {fetcher, requests} = server(files);
  const reader = createBundleReader({root, fetcher, decompress: gunzip, keep: 1});
  await assert.rejects(reader.tile(10, 544, 380), /404/);
  files['index.json'] = {zoom: 8, bundles: ['136/95', '137/95']};
  await assert.rejects(reader.tile(10, 544, 380), /404/);
  files['8/136/95.bundle.gz'] = gzipSync(encodeBundle([['10/544/380', bytes(1)]]));
  files['8/137/95.bundle.gz'] = gzipSync(encodeBundle([['10/548/380', bytes(2)]]));
  assert.deepEqual([...new Uint8Array(await reader.tile(10, 544, 380))], [1]);
  await reader.tile(10, 548, 380);
  await reader.tile(10, 544, 380);
  assert.deepEqual(requests.filter(r => r.startsWith('8/136')), ['8/136/95.bundle.gz', '8/136/95.bundle.gz', '8/136/95.bundle.gz'], 'retried after failing, then fetched again after eviction');
});

test('an earlier one-file-per-tile snapshot and the empty first-run index still read', async () => {
  const {fetcher, requests} = server({'index.json': {tiles: ['10/544/380']}, '10/544/380.pbf.gz': gzipSync(bytes(7, 7))});
  const legacy = createBundleReader({root, fetcher, decompress: gunzip});
  assert.deepEqual([...new Uint8Array(await legacy.tile(10, 544, 380))], [7, 7]);
  assert.equal(await legacy.tile(10, 545, 380), null);
  assert.deepEqual(requests, ['index.json', '10/544/380.pbf.gz']);
  const empty = createBundleReader({root, fetcher: server({'index.json': {tiles: []}}).fetcher, decompress: gunzip});
  assert.equal(await empty.tile(10, 544, 380), null);
});

test('cancelled snapshot reads skip the index, body or decompression as soon as possible', async () => {
  let release, decoded = 0;
  const requests = [];
  const reader = createBundleReader({root, decompress: async data => { decoded++; return data; },
    fetcher: async (url, {signal}) => {
      requests.push(url);
      if (url.endsWith('index.json')) {
        assert.equal(signal.aborted, false);
        return {ok:true, json:()=>new Promise(resolve=>{release=resolve;})};
      }
      return {ok:true, arrayBuffer:async()=>{late.abort();return bytes(1).buffer;}};
    }});
  const early = new AbortController(), mid = new AbortController(), late = new AbortController();
  early.abort();
  await assert.rejects(reader.tile(10,544,380,early.signal),{name:'AbortError'});
  assert.deepEqual(requests,[]);
  const stopped = assert.rejects(reader.tile(10,544,380,mid.signal),{name:'AbortError'});
  const transferred = assert.rejects(reader.tile(10,545,380,late.signal),{name:'AbortError'});
  await new Promise(setImmediate);
  mid.abort();
  release({tiles:['10/544/380','10/545/380']});
  await Promise.all([stopped,transferred]);
  assert.deepEqual(requests,[root+'index.json',root+'10/545/380.pbf.gz']);
  assert.equal(decoded,0);
});

test('a malformed snapshot index does not become a permanently empty tile set', async () => {
  const files = {'index.json': {tiles:'not an index'}};
  const {fetcher,requests} = server(files);
  const reader = createBundleReader({root,fetcher});
  await assert.rejects(reader.tile(10,544,380),/Invalid tile index/);
  files['index.json'] = {bundles:['136/95']};
  await assert.rejects(reader.tile(10,544,380),/Invalid tile index zoom/);
  files['index.json'] = {tiles:['10/544/380']};
  files['10/544/380.pbf.gz'] = bytes(8);
  assert.deepEqual([...new Uint8Array(await reader.tile(10,544,380))],[8]);
  assert.equal(requests.filter(path=>path==='index.json').length,3);
});

test('pending bundles stay shared when panning beyond the decoded cache capacity', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const reads = [];
  const reader = createBundleReader({root, keep:1, validatedBundleIndex:{zoom:8,bundles:['136/95','137/95']},
    decompress: data => data, fetcher:async (url,{signal}) => {
      reads.push(url);
      const first = url.endsWith('136/95.bundle.gz');
      if (first) await gate;
      assert.equal(signal.aborted, false);
      return {ok:true, arrayBuffer:() => encodeBundle([[first?'10/544/380':'10/548/380',bytes(7)]])};
    }});
  const controller = new AbortController();
  const gone = reader.tile(10,544,380,controller.signal);
  await reader.tile(10,548,380);
  const kept = reader.tile(10,544,380);
  controller.abort();
  await assert.rejects(gone, {name:'AbortError'});
  assert.equal(reads.length, 2, 'no duplicate when the view returns before the body arrives');
  release();
  assert.deepEqual([...new Uint8Array(await kept)], [7]);
  await reader.tile(10,548,380);
  assert.equal(reads.length, 3, 'completed cache still holds only one decoded archive');
});

for (const stage of ['index', 'bundle']) test(`stalled ${stage} body times out and cannot overwrite a later success`, async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let release, stuck, attempts = 0;
  const reader = createBundleReader({root, decompress: data => data, fetcher: async (url, {signal}) => {
    const index = url.endsWith('index.json');
    const read = () => {
      if (index === (stage === 'index') && ++attempts === 1) {
        stuck = signal;
        return new Promise(resolve => { release = resolve; });
      }
      return index ? {zoom:8,bundles:['136/95']} : encodeBundle([['10/544/380',bytes(2)]]);
    };
    return {ok:true, json:read, arrayBuffer:read};
  }});
  const tile = () => reader.tile(10,544,380);
  const a = new AbortController();
  const cancelled = reader.tile(10,544,380,a.signal);
  const expired = assert.rejects(tile(), {name:'TimeoutError'});
  await new Promise(setImmediate);
  a.abort();
  await assert.rejects(cancelled, {name:'AbortError'});
  assert.equal(stuck.aborted,false);
  t.mock.timers.tick(20000);
  await expired;
  assert.equal(stuck.aborted,true);
  assert.deepEqual([...new Uint8Array(await tile())], [2]);
  release(stage === 'index' ? {tiles:[]} : encodeBundle([['10/544/380',bytes(1)]]));
  await new Promise(setImmediate);
  assert.deepEqual([...new Uint8Array(await tile())], [2]);
  assert.equal(attempts,2);
});

test('invalid offsets, non-integer coordinates and duplicate keys cannot alias real tile bytes', () => {
  const broken = entry => {
    const header = new TextEncoder().encode(JSON.stringify({tiles:[[3,0,0,0,1],entry]}));
    const out = new Uint8Array(9 + header.length);
    out.set(encodeBundle([]).subarray(0,4));
    new DataView(out.buffer).setUint32(4,header.length,true);
    out.set(header,8);
    return out;
  };
  for (const invalid of [[3,1,0,-1,1], [3,1,0,0,-1], [3,1.5,0,0,1], [3,0,0,0,1]])
    assert.throws(() => decodeBundle(broken(invalid)), /tile bundle entry/);
});

// A generation identity must survive the startup reader's independent shared
// lifetime; otherwise a pending digest can be evicted by an unrelated view.
const releaseDigest = async data => {
  const hash = await crypto.subtle.digest('SHA-256',data);
  return Buffer.from(hash).toString('hex');
};
const releaseBundle = (key,value) => encodeBundle([[key,bytes(value)]]);
for (const immutable of [true,false]) test(`generation-bound ${immutable?'immutable':'legacy'} bundle coalesces retained consumers through delayed digest`, async () => {
  const a=releaseBundle('10/544/380',1), b=releaseBundle('10/548/380',2);
  const [ha,hb]=await Promise.all([releaseDigest(a),releaseDigest(b)]);
  let release,started;const firstDigest=new Promise(resolve=>{started=resolve;}); const gate=new Promise(resolve=>{release=resolve;});
  const reads=[];let digests=0;
  const identity=new Map([['8/136/95',{expected:ha,immutable,digest:async data=>{digests++;started();await gate;return releaseDigest(data)}}],['8/137/95',{expected:hb,immutable,digest:releaseDigest}]]);
  const reader=createBundleReader({root,keep:1,validatedBundleIndex:{zoom:8,bundles:['136/95','137/95']},bundleIdentity:identity,decompress: data=>data,
    fetcher:async (url,{signal}={})=>{reads.push(url);assert.notEqual(signal?.aborted,true);return {ok:true,arrayBuffer:()=>url.includes('/136/')?a:b}}});
  const gone=new AbortController();let cancellation;const cancelled=reader.tile(10,544,380,gone.signal).then(()=>{cancellation='resolved'},e=>{cancellation=e.name});
  // Without digest support the test must fail rather than hanging.
  await Promise.race([firstDigest,new Promise((_,reject)=>setTimeout(()=>reject(new Error('identity digest not reached')),1000))]);
  assert.deepEqual([...new Uint8Array(await reader.tile(10,548,380))],[2]);
  const kept=reader.tile(10,544,380);gone.abort();await new Promise(setImmediate);
  const heldReads=reads.length, earlyCancellation=cancellation;release();await cancelled;assert.equal(heldReads,2,'pending identity read was not evicted');assert.equal(earlyCancellation,'AbortError','obsolete consumer stopped before digest completed');assert.deepEqual([...new Uint8Array(await kept)],[1]);assert.equal(digests,1);
  const expected=immutable?root+`members/${ha}/8/136/95.bundle.gz`:root+`8/136/95.bundle.gz?atb1=${ha}`;
  assert.equal(reads[0],expected);assert.equal(reads[1],immutable?root+`members/${hb}/8/137/95.bundle.gz`:root+`8/137/95.bundle.gz?atb1=${hb}`);
  await reader.tile(10,548,380);assert.equal(reads.length,3,'completed cache still respects capacity');
});

test('a generation digest timeout or mismatch never admits unverified bytes',async t=>{
  const good=releaseBundle('10/544/380',7), bad=releaseBundle('10/544/380',9);const hash=await releaseDigest(good);
  t.mock.timers.enable({apis:['setTimeout']});let release,attempt=0,signal;
  const id=new Map([['8/136/95',{expected:hash,immutable:true,digest:async data=>{if(attempt===1)return new Promise(resolve=>{release=resolve;});return releaseDigest(data)}}]]);
  const reader=createBundleReader({root,validatedBundleIndex:{zoom:8,bundles:['136/95']},bundleIdentity:id,decompress:data=>data,fetcher:async (_,init={})=>{signal=init.signal;++attempt;return {ok:true,arrayBuffer:()=>attempt===2?bad:good}}});
  const tile=()=>reader.tile(10,544,380);let outcome;const first=tile().then(()=>{outcome='resolved'},e=>{outcome=e.name});
  await new Promise(setImmediate);
  assert.equal(typeof release,'function');const oldSignal=signal;t.mock.timers.tick(20000);await new Promise(setImmediate);const expired=outcome;
  if(expired!=='TimeoutError'){release(hash);await first;assert.equal(expired,'TimeoutError','digest must be inside the independent read deadline');}
  await first;assert.equal(oldSignal.aborted,true);
  await assert.rejects(tile(),/selected release/);assert.deepEqual([...new Uint8Array(await tile())],[7]);release(hash);await new Promise(setImmediate);assert.deepEqual([...new Uint8Array(await tile())],[7]);assert.equal(attempt,3);
});

test('decoded snapshot budgets are shared by readers, not a per-folder cache count',async()=>{
  const {createAssetBudget} = await import('../styles/asset-request.mjs');
  const tile=['10/544/380',new Uint8Array(4 * 1024 * 1024)];
  tile[1].fill(77);
  const body=encodeBundle([tile]);
  const budget=createAssetBudget(body.byteLength*2);
  const reads=[];
  const make=folder=>createBundleReader({root:'https://atlas.example/'+folder+'/',cacheBudget:budget,
    validatedBundleIndex:{zoom:8,bundles:['136/95']},
    fetcher:async url=>{reads.push(url);return {ok:true,arrayBuffer:async()=>body.slice().buffer}},decompress:data=>data});
  const a=make('a'),b=make('b'),c=make('c'); const get=r=>r.tile(10,544,380);
  const a1=await get(a);await get(b);await get(a);await get(c);
  assert.equal(budget.retainedBytes,body.byteLength*2);
  assert.equal(new Uint8Array(a1)[0],77);
  assert.deepEqual(new Uint8Array(await get(a)),tile[1]);
  assert.equal(reads.length,3,'retained A is still cached after C displaces B');
  await get(b);
  assert.equal(reads.length,4,'global least-recently-used B is reloaded');
  assert.equal(budget.retainedBytes,body.byteLength*2);
});

test('a bundle larger than byte budget stays usable without evicting small decoded bundles',async()=>{
  const {createAssetBudget}=await import('../styles/asset-request.mjs');
  const small=encodeBundle([['10/544/380',bytes(7)]]);
  const large=encodeBundle([['10/548/380',new Uint8Array(8192).fill(6)]]);
  const budget=createAssetBudget(small.byteLength*2),reads=[];
  let release;const gate=new Promise(resolve=>release=resolve);
  const r=createBundleReader({root,cacheBudget:budget,validatedBundleIndex:{zoom:8,bundles:['136/95','137/95']},
    decompress:data=>data,fetcher:async url=>{reads.push(url);if(url.includes('/137/'))await gate;return{ok:true,arrayBuffer:async()=>url.includes('/137/')?large:small}}});
  assert.deepEqual([...new Uint8Array(await r.tile(10,544,380))],[7]);
  const a=r.tile(10,548,380),b=r.tile(10,548,380);await new Promise(setImmediate);assert.equal(reads.length,2);release();
  let [x,y]=await Promise.all([a,b]);assert.deepEqual(new Uint8Array(x),new Uint8Array(y));assert.equal(new Uint8Array(x)[0],6);
  assert.equal(budget.retainedBytes,small.byteLength);
  await r.tile(10,544,380);assert.equal(reads.length,2,'oversized archive did not displace small cache');
  await r.tile(10,548,380);assert.equal(reads.length,3,'oversized archive is not retained');
});

test('deduplicated tile aliases are charged for one complete backing buffer', async()=>{
 const {createAssetBudget}=await import('../styles/asset-request.mjs');
 const value=new Uint8Array(8192).fill(42), body=encodeBundle([['10/544/380',value],['10/545/380',value]]);
 const budget=createAssetBudget(body.byteLength);let reads=0;
 const r=createBundleReader({root,cacheBudget:budget,validatedBundleIndex:{zoom:8,bundles:['136/95']},decompress:x=>x,
 fetcher:async()=>{reads++;return{ok:true,arrayBuffer:async()=>body.buffer}}});
 const [a,b]=await Promise.all([r.tile(10,544,380),r.tile(10,545,380)]);
 assert.equal(budget.retainedBytes,body.byteLength);assert.equal(reads,1);
 new Uint8Array(a)[0]=1;assert.equal(new Uint8Array(b)[0],42);assert.equal(new Uint8Array(await r.tile(10,544,380))[0],42);
});

for(const stage of ['headers','body','decompress']) test(`legacy snapshot ${stage} timeout settles a stationary tile; retry remains independent`,async t=>{
 t.mock.timers.enable({apis:['setTimeout']});let release,attempt=0,firstSignal;
 const old=bytes(1).buffer,fresh=bytes(9).buffer;
 const reader=createBundleReader({root,timeout:20,
   fetcher:async(url,{signal}={})=>{
     if(url.endsWith('index.json'))return {ok:true,json:async()=>({tiles:['10/544/380']})};
     ++attempt;if(attempt===1){firstSignal=signal;if(stage==='headers')return new Promise(r=>release=()=>r({ok:true,arrayBuffer:async()=>old}));
      if(stage==='body')return {ok:true,arrayBuffer:()=>new Promise(r=>release=()=>r(old))};}
     return {ok:true,arrayBuffer:async()=>attempt===1?old:fresh};
   },
   decompress:data=>attempt===1&&stage==='decompress'?new Promise(r=>release=()=>r(old)):data});
 let outcome='pending';const first=reader.tile(10,544,380).then(v=>outcome='resolved',e=>outcome=e.name);
 await new Promise(setImmediate);assert.equal(typeof release,'function');
 t.mock.timers.tick(20);await new Promise(setImmediate);
 const observed=outcome,aborted=firstSignal?.aborted;
 if(observed==='pending') {release();await first;assert.equal(observed,'TimeoutError','legacy tile remained pending past deadline');}
 await first;assert.equal(observed,'TimeoutError');assert.equal(aborted,true);
 assert.deepEqual([...new Uint8Array(await reader.tile(10,544,380))],[9]);
 release();await new Promise(setImmediate);assert.deepEqual([...new Uint8Array(await reader.tile(10,544,380))],[9]);
});

test('aborting a legacy tile settles even if the provider body ignores signal',async()=>{
 let started,release;const gate=new Promise(r=>started=r);
 const reader=createBundleReader({root,fetcher:async url=>url.endsWith('index.json')
  ?{ok:true,json:async()=>({tiles:['10/544/380']})}
  :{ok:true,arrayBuffer:()=>{started();return new Promise(r=>release=r)}},decompress:data=>data});
 const controller=new AbortController();let outcome='pending';
 const first=reader.tile(10,544,380,controller.signal).then(()=>outcome='resolved',e=>outcome=e.name);
 await gate;controller.abort();await new Promise(setImmediate);const observed=outcome;
 release(bytes(1).buffer);await first;assert.equal(observed,'AbortError');
});

test('variable-depth and fixed indexes compete for the same decoded budget without changing lookup paths', async () => {
  const {createAssetBudget} = await import('../styles/asset-request.mjs');
  const body = encodeBundle([['10/544/380', bytes(17, 83)]]);
  const cacheBudget = createAssetBudget(body.byteLength);
  const paths = [];
  const options = {
    cacheBudget, root: 'https://atlas.example/',
    fetcher: async url => {
      paths.push(new URL(url).pathname);
      if (url.endsWith('index.json')) return Response.json({leaf: '9/272/190'});
      return new Response(body);
    },
  };
  const variable = createBundleReader({...options, bundleLookup: index =>
    (z, x, y) => z === 10 && x === 544 && y === 380 ? index.leaf : null});
  const fixed = createBundleReader({...options, validatedBundleIndex: {zoom: 8, bundles: ['136/95']}});
  assert.equal(await variable.tile(10, 545, 380), null);
  for (const reader of [variable, variable, fixed, variable]) {
    const copy = await reader.tile(10, 544, 380);
    assert.deepEqual(new Uint8Array(copy), bytes(17, 83));
    structuredClone(copy, {transfer: [copy]});
    assert.equal(cacheBudget.retainedBytes, body.byteLength);
  }
  assert.deepEqual(paths, ['/index.json', '/9/272/190.bundle.gz', '/8/136/95.bundle.gz', '/9/272/190.bundle.gz']);
});
