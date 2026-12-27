import test from 'node:test';
import assert from 'node:assert/strict';
import {archiveSource, createRailPilot, intersectsPilot, pilotRequest, PILOT_GRID} from '../styles/rail-pilot.mjs';

const root = new URL('https://atlas.example/sub/data/rail-pilot/');
const current = 'b'.repeat(64), old = 'a'.repeat(64), name = id => `manifest-${id}.json`;
const manifest = id => ({schema:1, region:'tokyo', grid:PILOT_GRID, generation:id,
  source:{sourceDate:'2026-12-01'}, archives:Object.fromEntries(['tracks','stations'].map(group => [group,
    {sha256:id, file:`${group}-${id}.pmtiles`, bytes:2048,tiles:1,minzoom:7,maxzoom:16}]))});
const signal = new AbortController().signal;

test('shared source boundary resolves display, language and z14 halo without a remote fallback', () => {
  for (const [layer,group] of [['railway_line_high','tracks'],['standard_railway_text_stations','stations'],
    ['standard_railway_grouped_station_areas','stations']]) {
    assert.equal(pilotRequest(`https://openrailwaymap.app/${layer}/14/14552/6448?lang=ja`),
      `atlas-pilot://${group}/14/14552/6448`);
  }
  assert.equal(intersectsPilot(7,113,50),true);
  assert.equal(pilotRequest('https://openrailwaymap.app/railway_line_high/11/1817/806'),null);
  assert.equal(pilotRequest('https://openrailwaymap.app/railway_signals/14/14552/6448'),null);
  assert.equal(pilotRequest('https://tiles.example/railway_line_high/11/1819/806'),undefined);
});

test('ignored and incorrect Range responses are rejected before reading any data',async()=>{
  for(const response of [new Response('whole'),new Response('abcd',{status:206,headers:{'content-length':'4','content-range':'bytes 1-4/1000'}})]){
    let read = false; response.arrayBuffer=()=>{read=true;};
    const source=archiveSource(new URL('tracks.pmtiles',root),1000,()=>response);
    await assert.rejects(source.getBytes(0,4,signal),/unavailable/);
    assert.equal(read,false);
  }
});

test('a missing half of the candidate retains the complete previous generation including successful empty tiles',async()=>{
  const opened=[],states=[],saved=new Map(),storage={getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)};
  const pilot=createRailPilot({root,storage,now:()=>Date.parse('2026-12-05'),notify:s=>states.push(s),
    fetcher:async url=>Response.json(url.pathname.endsWith('current.json')?{current:name(current),previous:name(old)}:
      manifest(url.pathname.includes(old)?old:current)),
    makeArchive(source){
      const key=source.getKey();
      return {async getHeader(){if(key.includes('stations-'+current))throw Error('missing');
        return {specVersion:3,tileType:1,numAddressedTiles:1,minZoom:7,maxZoom:16};},
        async getZxy(){opened.push(key);return undefined;}};
    }});
  for(const group of ['tracks','stations']){
    const response=await pilot.fetchTile(`atlas-pilot://${group}/11/1819/806`,{signal});
    assert.equal((await response.arrayBuffer()).byteLength,0);
  }
  assert.ok(opened.every(k=>k.includes(old)));
  assert.match(states.at(-1),/last-good/);
  pilot.camera([0,0]);assert.match(states.at(-1),/outside coverage/);
  pilot.camera([139.767,35.68]);assert.match(states.at(-1),/last-good/);
});

test('age, empty centre tiles and unreadable centre tiles have different status',async()=>{
  const states=[];
  let available=true;
  const pilot=createRailPilot({root,now:()=>Date.parse('2026-02-01')+365*86400000,notify:s=>states.push(s),
    fetcher:async url=>Response.json(url.pathname.endsWith('current.json')?{current:name(current)}:manifest(current)),
    makeArchive:()=>({getHeader:async()=>({specVersion:3,tileType:1,numAddressedTiles:1,minZoom:7,maxZoom:16}),
      async getZxy(){if(!available)throw Error('lost range');}})});
  pilot.camera([139.767,35.68],11);
  for(const group of ['tracks','stations'])await pilot.fetchTile(`atlas-pilot://${group}/11/1819/806`,{signal});
  assert.match(states.at(-1),/stale data.*no tracks or stations/);
  available=false;
  await assert.rejects(pilot.fetchTile('atlas-pilot://stations/11/1819/806',{signal}),/lost range/);
  assert.match(states.at(-1),/centre tile unavailable/);
});

test('no complete generation reports unavailable and a later retry recovers',async()=>{
  let time=Date.parse('2026-12-05'), up=false, message;
  const pilot=createRailPilot({root,now:()=>time,notify:s=>message=s,fetcher:async url=>{
    if(!up)return new Response(null,{status:503});
    return Response.json(url.pathname.endsWith('current.json')?{current:name(current)}:manifest(current));},
    makeArchive:()=>({getHeader:async()=>({specVersion:3,tileType:1,numAddressedTiles:1,minZoom:7,maxZoom:16}),
      getZxy:async()=>({data:new Uint8Array([1])})})});
  const read=()=>pilot.fetchTile('atlas-pilot://tracks/11/1819/806',{signal});
  await assert.rejects(read(),/No readable/);assert.match(message,/data unavailable/);
  up=true;time+=16000;
  assert.equal((await (await read()).arrayBuffer()).byteLength,1);
  assert.match(message,/2026-12-01/);
});

test('interrupted local publication preserves the previous pointer and rollback needs no build',async()=>{
  const {execFileSync}=await import('node:child_process');
  execFileSync('python3',['tests/fixtures/rail-pilot/test-publication.py']);
});

test('the count worker reads the z14 halo only for in-coverage centres',async t=>{
  const {installLabelProtocols}=await import('../styles/tile-labels.mjs');
  const registry={},requests=[];
  const previous=globalThis.Worker;
  globalThis.Worker=class {
    postMessage({id}){queueMicrotask(()=>this.onmessage({data:{id,result:{extent:4096,points:[]}}}));}
    terminate(){}
  };
  t.after(()=>{if(previous)globalThis.Worker=previous;else delete globalThis.Worker;});
  const adapters=installLabelProtocols({addProtocol:(name,handler)=>{registry[name]=handler;}},{},
    ()=>assert.fail('No public fallback'),{tileRetries:[],railPilot:{fetchTile:async url=>{
      requests.push(url);return new Response(new ArrayBuffer(0));
    }}});
  t.after(()=>adapters.dispose());
  const count=x=>registry.atlastracks({url:`atlastracks://14/${x}/6449`},{signal});
  assert.equal((await count(14560)).data.byteLength,0);
  assert.deepEqual(requests,[]);
  await count(14559);
  assert.ok(requests.includes('atlas-pilot://tracks/14/14560/6449'));
  assert.equal(requests.length,9);
});

test('pilot medium-tier labels use the unified WebGL layer and retain typed station identity',async t=>{
  const {installLabelProtocols,readTile}=await import('../styles/tile-labels.mjs');
  const {default:encode}=await import('vt-pbf');
  const point={type:1,id:7,tags:{id:'node-7',name:'Tokyo'},geometry:[[2048,2048]]};
  const bytes=encode.fromGeojsonVt({
    standard_railway_text_stations_med:{features:[point]},
    standard_railway_grouped_station_areas:{features:[point]},
  },{version:2,extent:4096});
  const requests=[];
  const adapters=installLabelProtocols({addProtocol(){}},{},()=>assert.fail('No public fallback'),
    {tileRetries:[],railPilot:{fetchTile:async url=>{requests.push(url);return new Response(bytes);}}});
  t.after(()=>adapters.dispose());
  const output=await adapters.stationTile('https://openrailwaymap.app/standard_railway_text_stations/7/113/50#stationtiers=1','en');
  assert.deepEqual(requests,['atlas-pilot://stations/7/113/50']);
  const {layers}=readTile(output);
  assert.deepEqual(Object.keys(layers),['standard_railway_text_stations']);
  const station=layers.standard_railway_text_stations.feature(0);
  assert.equal(station.properties.id,'node-7');
  assert.equal(station.properties.atlas_name,'Tokyo');
});
