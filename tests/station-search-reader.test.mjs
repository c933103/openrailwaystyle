import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {stageStationSearchDescriptor} from '../scripts/build-station-search-packs.mjs';
import {stationSearchPreviewEntry} from '../scripts/station-search-preview-entry.mjs';
import {createStationSearchReader} from '../styles/station-search-reader.mjs';
import {stationKeyPack,stationQueryKey,stationExactKey} from '../styles/station-search-keys.mjs';
const generation='a'.repeat(64), root='https://atlas.example/rail/data/station-search/';
const key=stationQueryKey('Taoyuan'), pack=stationKeyPack(key), start=175;
const station=['way-123',121.23,25.05,'station','train','桃園',{'name:en':'Taoyuan','name:etymology':'Ignored'},{operator:'TRA'}];
const json=x=>new Response(JSON.stringify(x));
function setup(options={}){
  const calls=[];let rangeBodyRead=0;
  const data=options.data??{schema:1,generation,rows:[station]};
  const payload=gzipSync(JSON.stringify(data));
  const end=start+payload.length-1;
  const rootPath='/rail/data/station-search/';
  const reader=createStationSearchReader({root,bootstrap:options.bootstrap,fetcher:async (url,opts)=>{
    calls.push([url,opts]); const p=new URL(url);
    if(p.pathname===rootPath+'manifest.json')return options.off?new Response(null,{status:404}):json({schema:1,generation,cap:98304});
    if(p.pathname===rootPath+generation+'/'+pack+'.json')return json({schema:1,generation:options.stale?'b'.repeat(64):generation,limited:options.limited,entries:options.entries??{[key]:[start,payload.length,1]}});
    assert.equal(p.pathname,rootPath+generation+'/'+pack+'.pack');
    assert.equal(opts.headers.Range,'bytes='+start+'-'+end);
    const body=options.noRange ? new ReadableStream({pull(c){++rangeBodyRead;c.enqueue(new Uint8Array(200));c.close();}},{highWaterMark:0}) : payload;
    return new Response(body,{status:options.noRange?200:206,headers:{'Content-Range':options.wrongRange?'bytes 1-9/10':'bytes '+start+'-'+end+'/'+(end+1),...(options.encoding?{'Content-Encoding':'gzip'}:{})}});
  }});
  return {calls,reader,get rangeBodyRead(){return rangeBodyRead;}};
}
test('current alternatives find stations, without replacing their primary language or proving identity',async()=>{
  const {tileStations,railwaySearchRows}=await import('../styles/map-model.mjs');
  const labels={alt_name:'Taoyuan; Peach Garden',old_name:'Oldtown','short_name:etymology':'Other'};
  const f=setup({data:{schema:1,generation,rows:[[...station.slice(0,6),labels,station[7]]]}});
  const {features}=await f.reader('Taoyuan');
  const p=features[0].properties;
  assert.equal(p.old_name,undefined);
  assert.equal(p['short_name:etymology'],undefined);
  const places=tileStations(features,'Peach Garden',[121,25]);
  assert.equal(places.length,1);assert.equal(places[0].osm_id,123);
  assert.equal(railwaySearchRows(places,r=>r.name)[0].title,'桃園');
  assert.deepEqual(tileStations(features,'Oldtown',[121,25]),[]);
  const other={...features[0],properties:{...p,id:'node-456',name:'Taoyuan'}};
  const matches=tileStations([...features,other],'Taoyuan',[121,25]);
  assert.deepEqual(matches.map(r=>r.osm_id),[456,123]);
  assert.equal(tileStations(features,'Taoyuan',[121,25],[{...matches[0],name:'Taoyuan'}]).length,1);
  const only={...features[0],properties:{...p,name:null,alt_name:'Hořice; Plzeň'}};
  const folded=tileStations([only],'Plzen',[121,25]);
  assert.equal(railwaySearchRows(folded,r=>r.name)[0].title,'Plzeň');
  assert.equal(folded[0].name,null);
});
test('an exact indexed alias outranks a partial drawn copy before the result limit',async()=>{
  const {tileStations}=await import('../styles/map-model.mjs');
  const point=(id,name,x,extra={})=>({properties:{id,name,...extra},geometry:{type:'Point',coordinates:[x,0]}});
  const drawn=point('node-123','Central East',1);
  const indexed=point('node-123','Central East',1,{alt_name:'Central'});
  const nearby=Array.from({length:33},(_,i)=>point('node-'+(200+i),'Central Park '+i,i/100));
  for(const copies of [[drawn,indexed],[indexed,drawn]]){
    const results=tileStations([...nearby,...copies],'Central',[0,0],[],32);
    assert.equal(results.length,32);
    assert.equal(results[0].osm_id,123);
    assert.equal(results[0].name,'Central East');
    assert.equal(results[0].alt_name,'Central');
    assert.equal(results[1].osm_id,200);
    assert.equal(tileStations(copies,'Central',[0,0]).length,1);
  }
  const first=point('node-123','Central East',1,{ref:'drawn'});
  assert.equal(tileStations([first,indexed],'Central East',[0,0])[0].ref,'drawn');
});
test('station index reads only the selected range and preserves typed station fields',async()=>{
 const f=setup();assert.equal(f.calls.length,0);
 const result=await f.reader('Taoyuan');
 assert.equal(result.status,'complete');
 assert.deepEqual(result.features,[{type:'Feature',properties:{id:'way-123',name:'桃園','name:en':'Taoyuan',feature:'station',station:'train',state:'present',operator:'TRA'},geometry:{type:'Point',coordinates:[121.23,25.05]}}]);
 assert.equal(f.calls.length,3);
 assert.ok(f.calls.every(([,o])=>o.redirect==='error'));
 await f.reader('Taoyuan'); assert.equal(f.calls.length,5,'generation directory reused');
});
test('legacy, missing and broad are not conflated; malformed range, generation or row fails closed',async()=>{
 for(const [args,expected,n] of [[{off:true},'off',1],[{entries:{}},'complete',2],[{entries:{[key]:null}},'broad',2],[{stale:true},'unavailable',2],[{noRange:true},'unavailable',3],[{wrongRange:true},'unavailable',3],[{encoding:true},'unavailable',3],[{data:{schema:1,generation:'c'.repeat(64),rows:[station]}},'unavailable',3],[{data:{schema:1,generation,rows:[[...station.slice(0,1),999,...station.slice(2)]]}},'unavailable',3]]){
  const f=setup(args);
  assert.deepEqual(await f.reader('Taoyuan'),{status:expected,features:[]});
  assert.equal(f.calls.length,n);
  assert.equal(f.rangeBodyRead,0,'full-file response is not read');
 }
 const f=setup();assert.deepEqual(await f.reader('東'),{status:'off',features:[]});assert.equal(f.calls.length,0);
});
test('slow index respects its deadline and existing parent cancellation',async()=>{
 let observed=0;
 const fetcher=async (_,opts)=>{observed++; return new Promise((resolve,reject)=>{
   opts.signal.throwIfAborted();
   opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true});
 });};
 const reader=createStationSearchReader({root,fetcher,limitMs:5});
 assert.equal((await reader('Tokyo')).status,'unavailable');
 const parent=AbortSignal.abort();
 assert.equal((await reader('Tokyo',parent)).status,'unavailable');
 assert.equal(observed,2);
});

test('capped prefix can return exact-name rows without implying completeness',async()=>{
 const len=gzipSync(JSON.stringify({schema:1,generation,rows:[station]})).length;
 const f=setup({entries:{[key]:null,[stationExactKey('Taoyuan')]:[start,len,1]}});
 const exact=await f.reader('  TAOYUAN  ');
 assert.equal(exact.status,'broad');
 assert.equal(exact.features[0].properties.id,'way-123');
 assert.equal(f.calls.length,3);
 assert.deepEqual(await f.reader('Taoyuan east'),{status:'broad',features:[]});
 assert.equal(f.calls.length,4,'no extra range without an exact key');
});

test('a limited prefix can answer a specific name in a single bounded range and still warns',async()=>{
 const len=gzipSync(JSON.stringify({schema:1,generation,rows:[station]})).length;
 const f=setup({limited:{[key]:true},entries:{[key]:[0,10,1],[stationExactKey('Taoyuan')]:[start,len,1]}});
 const hit=await f.reader('Taoyuan');
 assert.equal(hit.status,'limited');
 assert.equal(hit.features[0].properties.id,'way-123');
 assert.equal(f.calls.length,3);
});
test('first-party HTML bootstrap skips the manifest without any startup request',async()=>{
 const f=setup({bootstrap:'1:'+generation+':98304'});
 assert.equal(f.calls.length,0);
 assert.equal((await f.reader('Taoyuan')).features[0].properties.id,'way-123');
 assert.deepEqual(f.calls.map(([u])=>new URL(u).pathname.split('/').at(-1)),[pack+'.json',pack+'.pack']);
 assert.equal((await f.reader('Taoyuan')).status,'complete');
 assert.equal(f.calls.length,3,'warm lookup reuses only the matching directory');
});

test('stale search bootstrap refreshes once before trusting a miss',async t=>{
 for(const failure of ['directory-404','range-410','miss'])await t.test(failure,async()=>{
  const old='b'.repeat(64), calls=[];
  const fixture=async (url,opts)=>{
   const leaf=new URL(url).pathname.split('/').slice(-2).join('/');
   calls.push([leaf,opts.cache,opts.signal]);
   if(leaf.includes(old)){
    if(failure==='directory-404')return new Response(null,{status:404});
    if(leaf.endsWith('.pack'))return new Response(null,{status:410});
    const len=gzipSync(JSON.stringify({schema:1,generation,rows:[station]})).length;
    return json({schema:1,generation:old,entries:failure==='miss'?{}:{[key]:[start,len,1]}});
   }
   if(leaf.endsWith('manifest.json'))return json({schema:1,generation,cap:98304});
   // Match the fixture's generation and row integrity, independent of expiry path.
   if(leaf.endsWith('.json')){
    const length=gzipSync(JSON.stringify({schema:1,generation,rows:[station]})).length;
    return json({schema:1,generation,entries:{[key]:[start,length,1]}});
   }
   const raw=gzipSync(JSON.stringify({schema:1,generation,rows:[station]}));
   const end=start+raw.length-1;
   return new Response(raw,{status:206,headers:{'Content-Range':'bytes '+start+'-'+end+'/'+(end+1)}});
  };
  const reader=createStationSearchReader({root,bootstrap:'1:'+old+':98304',fetcher:fixture});
  assert.equal((await reader('Taoyuan')).features[0].properties.id,'way-123');
  assert.equal(calls.filter(([p])=>p.endsWith('manifest.json')).length,1);
  assert.equal(calls.find(([p])=>p.endsWith('manifest.json'))[1],'no-store');
  assert.equal(new Set(calls.map(([,,signal])=>signal)).size,1,'a retry shares the original deadline');
  assert.equal((await reader('Taoyuan')).features[0].properties.id,'way-123');
  assert.equal(calls.filter(([p])=>p.endsWith('manifest.json')).length,1,'warm lookup uses the verified new generation');
 });
});

test('malformed bootstrap falls back to the on-demand manifest, not an arbitrary URL',async()=>{
 for(const bootstrap of ['1:https://other.example/:98304','1:'+generation+':98305','2:'+generation+':98304']){
  const f=setup({bootstrap});
  assert.equal((await f.reader('Taoyuan')).status,'complete');
  assert.match(f.calls[0][0],/manifest\.json$/);
 }
});

test('a confirmed miss makes no repeated request for the same directory',async()=>{
 const f=setup({bootstrap:'1:'+generation+':98304',entries:{}});
 assert.deepEqual(await f.reader('Taoyuan'),{status:'complete',features:[]});
 assert.deepEqual(f.calls.map(([u])=>new URL(u).pathname.split('/').at(-1)),[pack+'.json','manifest.json']);
});

test('staged HTML contains one strict descriptor, not scripts, preloads or URLs',()=>{
 const marker='<meta name="atlas-station-search" content="">';
 const seed={schema:1,generation,cap:98304};
 assert.equal(stageStationSearchDescriptor('<head>'+marker+'</head>',seed),
  '<head><meta name="atlas-station-search" content="1:'+generation+':98304"></head>');
 for(const html of ['',marker+marker])assert.throws(()=>stageStationSearchDescriptor(html,seed));
 assert.throws(()=>stageStationSearchDescriptor(marker,{...seed,generation:'"><script>'}));
});

test('the hosted browser fixture replaces an already populated Pages descriptor',()=>{
 const empty='<meta name="atlas-station-search" content="">';
 const staged=stageStationSearchDescriptor('<head>'+empty+'</head>',{schema:1,generation,cap:98304});
 const fixture={schema:1,generation:'b'.repeat(64),cap:90000};
 assert.throws(()=>stageStationSearchDescriptor(staged,fixture),/exactly one empty/);
 assert.equal(stationSearchPreviewEntry(staged,fixture),stageStationSearchDescriptor('<head>'+empty+'</head>',fixture));
 assert.equal(stationSearchPreviewEntry(staged,null),'<head>'+empty+'</head>');
 assert.equal(stationSearchPreviewEntry('<head>'+empty+'</head>',fixture),stationSearchPreviewEntry(staged,fixture));
 for(const broken of ['<head></head>',staged+staged,staged+staged.replace(generation,'bad'),staged.replace(generation,'bad')])
  assert.throws(()=>stationSearchPreviewEntry(broken,fixture));
});

test('search retains literal matches and signals a capped fallback without requesting a second range',async()=>{
 const f=setup({limited:{[key]:true}});
 const result=await f.reader('Taoyuan');
 assert.equal(result.status,'limited');
 assert.equal(result.features[0].properties.id,'way-123');
 assert.equal(f.calls.length,3);
});
