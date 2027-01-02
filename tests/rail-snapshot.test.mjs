import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequestPool} from '../styles/request-pool.mjs';
import {createRailTileReader,createRailSnapshot,SNAPSHOT_MANIFEST} from '../styles/rail-snapshot.mjs';
import encode from 'vt-pbf';
import {indexRailParent,sliceRailParent,snapshotTileRequest} from '../styles/rail-snapshot-tiles.mjs';
import {railProviderTileURL,RAIL_TILE_RANGES} from '../styles/rail-source-catalog.mjs';
import {installLabelProtocols,readTile} from '../styles/tile-labels.mjs';
import {ORM} from '../styles/map-model.mjs';
import {countTile} from '../styles/track-tiles.mjs';
import {center,railwayFixture,xyz} from '../scripts/checks/rail-snapshot-fixture.mjs';

const dataRoot='https://atlas.invalid/data/';
// Detail tiles can also consult Atlas's independent shared-road speed index.
function sharedSpeedFixture(url) {
  return String(url)===dataRoot+'shared-speeds.json.gz' && Response.json({schema:1,index:'fixture',
    complete:true,oldest:'2026-01-01T00:00:00Z',newest:'2026-01-01T00:00:00Z',sha256:'c'.repeat(64),ways:1,rows:[]});
}
const line='railway_line_high',stations='standard_railway_text_stations';
const address=(layer=line,z=14)=>ORM+'/'+layer+'/'+xyz(center,z).join('/');
const physical=(...args)=>railProviderTileURL(address(...args));
function harness(t,live=()=>{throw new TypeError('offline');}) {
  const fixture=railwayFixture(),calls=[],handlers={};
  const fetcher=async (url,options)=>{
    const speeds=sharedSpeedFixture(url);
    if(speeds)return speeds;
    calls.push(String(url));
    if(url.startsWith(ORM+'/')) return live(url,options);
    if(url===SNAPSHOT_MANIFEST)return Response.json(fixture.manifest);
    const hash=url.split('/').at(-1);
    assert.equal(url,'https://raw.githubusercontent.com/c933103/openrailwaystyle/'+
      fixture.manifest.revision+'/objects/'+hash.slice(0,2)+'/'+hash);
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    assert.ok(fixture.objects.has(hash),'no unbound reads');
    return new Response(fixture.objects.get(hash));
  };
  const adapters=installLabelProtocols({addProtocol(name,fn){handlers[name]=fn;}},{},fetcher,
    {dataRoot,tileRetries:[],timeout:2000});
  t.after(()=>adapters.dispose());
  const tile=async(layer=line,z=14,scheme='atlasrail')=>{
    const url=scheme+'://'+address(layer,z);
    const {data}=await handlers[scheme]({url},new AbortController());
    return readTile(data).layers;
  };
  return {calls,tile,handlers,adapters,fixture,fetcher};
}

test('the complete logical catalogue maps to bounded snapshot keys, including entrance and platform aliases',()=>{
  for(const [layer,[min,max]] of Object.entries(RAIL_TILE_RANGES)){
    for(const z of [min,max])assert.ok(snapshotTileRequest(physical(layer,z)),layer+' z'+z);
  }
  assert.ok(snapshotTileRequest(physical('standard_railway_platforms',15)));
  for (const url of ['https://example.org/railway_line_high/14/1/1',ORM+'/api/feature/x',
    ORM+'/railway_line_high,other/14/1/1',address()+'?token=x',address()+'#a',ORM+'/railway_line_high/14/16384/1',
    ORM+'/railway_line_high/17/0/0',ORM+'/railway_line_high',ORM+'/not_a_track/14/5/2'])
    assert.equal(snapshotTileRequest(url),undefined,url);
});

test('a cold disconnected session retains real way attributes, localized stations, clipping, group areas and close detail',async t=>{
  const {calls,tile,handlers}=harness(t);
  const [a,b]=await Promise.all([tile(),tile(stations)]);
  const way=a[line].feature(0);
  assert.equal(way.properties.id,'10-0');
  assert.equal(way.properties.maxspeed,120);
  assert.equal(way.properties.gaugeint0,1435);
  assert.equal(way.properties.owner,'Fixture Rail');
  assert.equal(a[line].extent,4096);
  assert.ok(way.bbox().every(v=>v>=-64 && v<=4160));
  assert.equal(b.standard_railway_grouped_station_areas.length,1);
  const {data}=await handlers.atlasstation({url:'atlasstation://en/'+address(stations)},new AbortController());
  assert.equal(readTile(data).layers[stations].feature(0).properties.atlas_name,'Atlas Test Station');
  assert.equal((await tile(line,10))[line].length,2,'siding is not a main line');
  assert.equal((await tile(line,12))[line].length,3);
  const platform=await tile('standard_railway_platform_edges',17);
  assert.equal(platform.standard_railway_platforms.feature(0).properties.ref,'5');
  assert.equal(platform.standard_railway_platform_edges.feature(0).properties.length,322.4);
  for (const layer of ['railway_signals','standard_station_entrances','electrification_catenary','electrification_substation','points_of_interest']){
    assert.equal((await tile(layer,17,'atlastext'))[layer].length,1,layer);
  }
  assert.equal(calls.filter(url=>!url.startsWith(ORM)).length,3,'one release, one regional directory and one parent pack');
  assert.equal(calls.filter(url=>url.startsWith(ORM)).length,0,'all map functions use Atlas first');
});

test('track worker receives the independent nine-tile halo, multilingual point and grouped polygon',async t=>{
  const previous=globalThis.Worker;
  t.after(()=>{globalThis.Worker=previous;});
  let received;
  globalThis.Worker=class {
    terminate(){}
    postMessage(message,transfer){
      const job=structuredClone(message,{transfer});
      received=job;
      queueMicrotask(()=>this.onmessage({data:{id:job.id,result:countTile(job,job.y)}}));
    }
  };
  const {handlers,calls}=harness(t);
  const {data,atlasCoverage}=await handlers.atlastracks({url:'atlastracks://'+xyz(center,14).join('/')},new AbortController());
  assert.equal(atlasCoverage,'complete');
  assert.ok(calls.every(url=>!url.startsWith(ORM)));
  assert.equal(received.tiles.length,9);
  assert.equal(received.areas.length,9);
  const counts=readTile(data).layers.atlas_track_counts;
  assert.ok(Array.from({length:counts.length},(_,i)=>counts.feature(i).properties).some(p=>p.tracks===2 && p.station));
});

test('Atlas wins even if ORM would immediately return a healthy empty response',async t=>{
  const {calls,tile}=harness(t,()=>new Response(new Uint8Array()));
  assert.ok((await tile())[line].length>0);
  assert.equal(calls[0],SNAPSHOT_MANIFEST);
  assert.ok(calls.every(url=>!url.startsWith(ORM)));
});

test('a verified empty Atlas cell is authoritative',async t=>{
  const {calls,handlers}=harness(t);
  const {data}=await handlers.atlasrail({url:'atlasrail://'+ORM+'/'+line+'/14/100/100'},new AbortController());
  assert.equal(data.byteLength,0);
  assert.deepEqual(calls,[SNAPSHOT_MANIFEST]);
});

for (const [name,response,attempts=1] of [
  ['unreachable',()=>{throw new TypeError('unavailable');},2],
  ['malformed',()=>new Response('<html>Bad gateway</html>')],
  ['HTTP 403',()=>new Response('',{status:403})],
  ['HTTP 503',()=>new Response('',{status:503})],
  ['rate limited',()=>new Response('',{status:429,headers:{'retry-after':'3600'}})],
]) {
  test('ORM can supply a valid tile when Atlas is '+name,async t=>{
    const {parent}=railwayFixture(),calls=[],handlers={};
    const adapters=installLabelProtocols({addProtocol:(scheme,handler)=>{handlers[scheme]=handler;}},{},async url=>{
      const speeds=sharedSpeedFixture(url);
      if(speeds)return speeds;
      calls.push(String(url));
      return url===SNAPSHOT_MANIFEST ? response() : new Response(parent);
    },{dataRoot,tileRetries:[]});
    t.after(()=>adapters.dispose());
    const {data}=await handlers.atlasrail({url:'atlasrail://'+address()},new AbortController());
    assert.equal(readTile(data).layers[line].feature(0).properties.id,'10-0');
    assert.deepEqual(calls,[...Array(attempts).fill(SNAPSHOT_MANIFEST),physical()]);
  });
}

test('a hung ORM transport and a saturated provider queue are irrelevant to an Atlas read',async t=>{
  const {fetcher}=harness(t);
  const pool=createRequestPool({perOrigin:1,retries:[],fetcher:async()=>new Promise(()=>{})});
  const snapshot=createRailSnapshot({fetcher});
  t.after(()=>{snapshot.dispose();pool.dispose();});
  const read=createRailTileReader({pool,snapshot});
  const controller=new AbortController();
  const blocked=pool.get(physical(),controller.signal);
  try {
    const [a,b]=await Promise.all([line,stations].map(layer=>read(physical(layer),controller.signal,{})));
    assert.ok(a.byteLength && b.byteLength);
    assert.equal(pool.stats().coalesced,0);
  } finally { controller.abort(); await assert.rejects(blocked,{name:'AbortError'}); }
});

for (const source of ['manifest','pack']) for (const failure of ['before headers','during the body']) {
  test('one interrupted Atlas '+source+' '+failure+' retries once for all layers without reaching ORM',async t=>{
    const {fixture,fetcher,calls}=harness(t);
    const attempts=[];
    const snapshot=createRailSnapshot({fetcher:async (url,options)=>{
      if(source==='manifest' ? url===SNAPSHOT_MANIFEST : url.endsWith('/'+fixture.pack)){
        attempts.push(options.signal);
        if(attempts.length===1){
          const error=new TypeError('connection reset');
          if(failure==='before headers')throw error;
          return new Response(new ReadableStream({start(controller){controller.error(error);}}));
        }
      }
      return fetcher(url,options);
    }});
    t.after(()=>snapshot.dispose());
    const read=createRailTileReader({snapshot,pool:{get:()=>assert.fail('unexpected ORM request')}});
    const {signal}=new AbortController();
    const data=await Promise.all([line,stations].map(layer=>read(physical(layer),signal,{})));
    assert.ok(readTile(data[0]).layers[line].length);
    assert.ok(readTile(data[1]).layers[stations].length);
    assert.equal(attempts.length,2);
    assert.equal(attempts[0],attempts[1],'the retry shares the original deadline');
    assert.equal(calls.length,3);
  });
}

test('a persistent Atlas pack interruption reaches the optional provider after exactly one retry',async t=>{
  const {fixture,fetcher}=harness(t);
  const attempts=[];
  const snapshot=createRailSnapshot({fetcher:async (url,options)=>{
    if(url.endsWith('/'+fixture.pack)){
      attempts.push('atlas');
      throw new TypeError('connection reset');
    }
    return fetcher(url,options);
  }});
  t.after(()=>snapshot.dispose());
  const read=createRailTileReader({snapshot,pool:{get:()=>{attempts.push('orm');return fixture.parent;}}});
  assert.equal(await read(physical(),new AbortController().signal,{}),fixture.parent);
  assert.deepEqual(attempts,['atlas','atlas','orm']);
});

test('an HTTP cooldown on an Atlas pack never turns into a transport retry',async t=>{
  const {fixture,fetcher}=harness(t);
  let attempts=0;
  const snapshot=createRailSnapshot({fetcher:async (url,options)=>{
    if(!url.endsWith('/'+fixture.pack))return fetcher(url,options);
    attempts++;
    return new Response('',{status:429,headers:{'retry-after':'3600'}});
  }});
  t.after(()=>snapshot.dispose());
  const read=createRailTileReader({snapshot,pool:{get:()=>fixture.parent}});
  for(let i=0;i<2;i++)assert.equal(await read(physical(),new AbortController().signal,{}),fixture.parent);
  assert.equal(attempts,1);
});

test('a corrupt pack and provider failure preserve a real failure and never poison the successful cache',async t=>{
  const {fixture,tile}=harness(t,()=>new Response('',{status:403}));
  const bytes=fixture.objects.get(fixture.pack);
  fixture.objects.set(fixture.pack,Buffer.from('wrong generation'));
  await assert.rejects(tile(),{status:403});
  fixture.objects.set(fixture.pack,bytes);
  assert.equal((await tile())[line].feature(0).properties.id,'10-0');
});

test('an incomplete first-party manifest cannot turn a provider error into an empty map',async t=>{
  const {fixture,tile}=harness(t,()=>new Response('',{status:503}));
  fixture.manifest.world=false;
  await assert.rejects(tile(),{status:503});
});

test('cancelling one reader preserves a sibling and aborting the only reader starts no snapshot traffic',async t=>{
  const {handlers,calls}=harness(t,async()=>new Response('',{status:403}));
  const controller=new AbortController();
  const read=c=>handlers.atlasrail({url:'atlasrail://'+address()},c);
  const only=read(controller);controller.abort();
  await assert.rejects(only,{name:'AbortError'});
  assert.equal(calls.filter(url=>url.startsWith(ORM)).length,0);
  const a=new AbortController();
  const first=read(a),second=read(new AbortController());
  a.abort();await assert.rejects(first,{name:'AbortError'});
  assert.ok((await second).data.byteLength>0);
});

test('native overview and detail bytes remain available for independent speed recovery',async t=>{
  const {fetcher,calls}=harness(t);
  const source=createRailSnapshot({fetcher});
  t.after(()=>source.dispose());
  const controller=new AbortController();
  const url=ORM+'/standard_railway_line_low/0/0/0';
  const low=await source.read(snapshotTileRequest(url),url,controller.signal,0);
  assert.equal(readTile(low).layers.standard_railway_line_low.length,1);
  const detail=physical();
  const high=await source.read(snapshotTileRequest(detail),detail,controller.signal,0);
  assert.equal(source.cachedBytes(detail),high);
  assert.equal(source.cachedBytes('https://example.org/x'),undefined);
  assert.ok(calls.every(url=>!url.startsWith(ORM)));
});

test('shared speed corrections can refresh a retained Atlas tile without asking ORM',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,11,29)});
  const {fetcher,calls}=harness(t);
  let attempts=0;
  const handlers={};
  const adapters=installLabelProtocols({addProtocol:(name,fn)=>{handlers[name]=fn;}},{},async(url,opts)=>{
    if(String(url)!==dataRoot+'shared-speeds.json.gz')return fetcher(url,opts);
    if(!attempts++)return new Response('',{status:503});
    const data=await sharedSpeedFixture(url).json();
    data.rows=[{id:10,mode:'rail',version:1,highway:'service',flagged:false,
      general:'maxspeed=120',rail:'maxspeed:rail=50',limit:50,unit:'km/h',label:'50'}];
    return Response.json(data);
  },{dataRoot,tileRetries:[]});
  t.after(()=>adapters.dispose());
  const read=()=>handlers.atlasrail({url:'atlasrail://'+address()},new AbortController());
  const first=await read();
  assert.equal(readTile(first.data).layers[line].feature(0).properties.maxspeed,120);
  t.mock.timers.tick(first.speedRecheck.delay);
  assert.equal(await first.speedRecheck.ready(),true);
  const recovered=await read();
  assert.equal(readTile(recovered.data).layers[line].feature(0).properties.maxspeed,50);
  assert.equal(attempts,2);
  assert.equal(calls.length,3);
  assert.ok(calls.every(url=>!url.startsWith(ORM)));
});

test('a stalled Atlas transport expires and a later view retries Atlas before the working alternate',async t=>{
  const fixture=railwayFixture(),calls=[];
  let now=100,online=false;
  const snapshot=createRailSnapshot({timeout:50,now:()=>now,fetcher:async url=>{
    calls.push(url);
    if(!online)return new Promise(()=>{});
    return url===SNAPSHOT_MANIFEST?Response.json(fixture.manifest):new Response(fixture.objects.get(url.split('/').at(-1)));
  }});
  const alternate={get:async url=>{calls.push(url);return new ArrayBuffer(0);}};
  const read=createRailTileReader({snapshot,pool:alternate});
  t.after(()=>snapshot.dispose());
  const signal=new AbortController().signal;
  assert.equal((await read(physical(),signal,{})).byteLength,0);
  assert.deepEqual(calls,[SNAPSHOT_MANIFEST,physical()]);
  now+=5000;
  online=true;
  assert.ok((await read(physical(),signal,{})).byteLength);
  assert.equal(calls[2],SNAPSHOT_MANIFEST);
  assert.equal(calls.filter(url=>url.startsWith(ORM)).length,1);
});

test('child tile boundaries retain painted tracks and equipment inside the 64-unit margin',()=>{
  // A line 32 units west and an entrance 32 units east of a child cell
  // still paint into it. Features 96 units outside must stay out.
  const extent=4096*1024,z=16,x=32,y=32,n=2**(z-10),size=extent/n;
  const at=(u,v)=>[x*size+u*size/4096,y*size+v*size/4096];
  const track=dx=>({type:2,geometry:[[at(-dx,500),at(-dx,1600)]],tags:{id:String(dx)+'-0'}});
  const entrance=dx=>({type:1,geometry:[at(4096+dx,1000)],tags:{id:dx}});
  const name='standard_station_entrances';
  const parent=indexRailParent(encode.fromGeojsonVt({
    [line]:{features:[track(32),track(96)]},[name]:{features:[entrance(32),entrance(96)]}
  },{version:2,extent}));
  const slice=layer=>readTile(sliceRailParent(parent,{x,y,z,px:0,py:0,layer})).layers[layer];
  const tracks=slice(line),points=slice(name);
  assert.equal(tracks.length,1);
  assert.deepEqual(tracks.feature(0).bbox(),[-32,500,-32,1600]);
  assert.equal(points.length,1);
  assert.deepEqual(points.feature(0).bbox(),[4128,1000,4128,1000]);
});

test('a missing center track tile keeps its transport failure, including terminal access errors',async t=>{
  const previous=globalThis.Worker;
  t.after(()=>{globalThis.Worker=previous;});
  globalThis.Worker=class { constructor(){assert.fail('missing center must not reach the counter');} };
  for(const status of [403,503]){
    const handlers={};
    const adapters=installLabelProtocols({addProtocol:(scheme,fn)=>{handlers[scheme]=fn;}},{},async url=>{
      if(url===SNAPSHOT_MANIFEST)return new Response('',{status:503});
      if(url===physical())return new Response('',{status});
      return new Response(new Uint8Array());
    },{dataRoot,tileRetries:[]});
    try {
      const url='atlastracks://'+xyz(center,14).join('/');
      await assert.rejects(handlers.atlastracks({url},new AbortController()),{status});
    } finally { adapters.dispose(); }
  }
});

for (const pauseAfter of ['manifest','directory']) test('new motion before snapshot '+pauseAfter+' completes defers the next optional object, not a visible join', async t=>{
  const fixture=railwayFixture(), reads=[];
  const url=physical(), tile=snapshotTileRequest(url);
  let moving=false,arrived;
  const checked=new Promise(resolve=>{arrived=resolve;});
  const snapshot=createRailSnapshot({
    timeout:1500,
    defer:priority=>{
      if(priority===2&&moving){arrived('deferred');return true;}
      return false;
    },
    fetcher:async address=>{
      const digest=address.split('/').at(-1);
      const kind=address===SNAPSHOT_MANIFEST?'manifest':digest===fixture.directory?'directory':'pack';
      if(moving)arrived(kind);
      reads.push(kind);
      if(kind===pauseAfter)moving=true;
      if(kind==='manifest')return Response.json(fixture.manifest);
      assert.ok(fixture.objects.has(digest));
      return new Response(fixture.objects.get(digest));
    }
  });
  t.after(()=>snapshot.dispose());
  const controller=new AbortController();
  const optional=snapshot.read(tile,url,controller.signal,2);
  // Settle the auxiliary reader in both the passing and failing test arms.
  const claim=await Promise.race([checked,optional.then(()=> 'unexpected completion')]);
  const both=await Promise.all([optional,snapshot.read(tile,url,new AbortController().signal,0)]);
  assert.equal(claim,'deferred');
  assert.deepEqual(reads,['manifest','directory','pack']);
  assert.deepEqual(both[0],both[1]);
  assert.equal(readTile(both[1]).layers[line].feature(0).properties.id,'10-0');
});
