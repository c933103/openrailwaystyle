import test from 'node:test';
import assert from 'node:assert/strict';
import {createMapLibreTileDemand} from '../styles/map-controls.mjs';
import {installLabelProtocols, readTile} from '../styles/tile-labels.mjs';
import {createSharedTileProtocols} from '../styles/shared-tile-protocols.mjs';
import {createFlatTileRequests} from '../styles/flat-tile-requests.mjs';
import {createFlatSourceLoader,flatTileURL} from '../styles/flat-source-loader.mjs';
import {SNAPSHOT_MANIFEST} from '../styles/rail-snapshot.mjs';
import {center,railwayFixture,xyz} from '../scripts/checks/rail-snapshot-fixture.mjs';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
const track='railway_line_high', signals='railway_signals';
const source=layer=>({type:'vector',tiles:[(layer===track?'atlasrail':'atlastext')+
  '://https://openrailwaymap.app/'+layer+'/{z}/{x}/{y}']});
const coord=z=>{const [,x,y]=xyz(center,z);return {x,y,z};};
const tile=(layer,z)=>flatTileURL(source(layer),coord(z));

function testMap(t, stage='pack'){
  const fixture=railwayFixture(), protocols=createSharedTileProtocols(), calls=[];
  const start=Promise.withResolvers(), gate=Promise.withResolvers();
  const api=installLabelProtocols(protocols,{},async (url,{signal})=>{
    const hash=String(url).split('/').at(-1);
    const kind=url===SNAPSHOT_MANIFEST?'manifest':hash===fixture.directory?'directory':hash===fixture.pack?'pack':'other';
    calls.push({kind,signal});
    if(kind===stage){start.resolve(signal);await gate.promise;signal.throwIfAborted();}
    if(kind==='manifest')return Response.json(fixture.manifest);
    if(kind==='other')return new Response(null,{status:403});
    return new Response(fixture.objects.get(hash));
  },{dataRoot:'https://atlas.invalid/data/',timeout:2500,tileRetries:[]});
  t.after(()=>{gate.resolve();api.dispose();});
  return {api,protocols,calls,ready:start.promise,answer:gate.resolve};
}

for(const stage of ['manifest','directory','pack']){
  test('WebGL: keep the running '+stage+' across a zoom and a second reader replacement',async t=>{
    const h=testMap(t,stage), demand=createMapLibreTileDemand();
    function enter(url){
      assert.ok(demand.tracks(url));
      const item={},entry=demand.enter(item,h.api.retainTileRead,url);
      const stamp=demand.begin(item,entry);
      return {retire:()=>demand.retire(item), read:()=>demand.read({...stamp,url,type:'arrayBuffer'},
        new AbortController(),h.protocols.read)};
    }
    const first=enter(tile(track,14)),old=first.read();
    const active=await h.ready;
    const mid=enter(tile(track,15));first.retire();
    await assert.rejects(old,{name:'AbortError'});
    const last=enter(tile(signals,16));mid.retire();
    await tick();
    assert.equal(active.aborted,false,'replacement still needs the same bytes');
    const incoming=last.read();h.answer();
    const {data}=await incoming;
    assert.equal(readTile(data).layers[signals].feature(0).properties.ref,'J20');
    last.retire();
    assert.deepEqual(h.calls.map(x=>x.kind),['manifest','directory','pack']);
  });
}

test('already admitted replacement joins before the older request is cancelled',async t=>{
  const h=testMap(t),old=new AbortController();
  const a=h.protocols.read({url:tile(track,14)},old);
  const active=await h.ready;
  const next=h.protocols.read({url:tile(signals,15)},new AbortController());
  old.abort();await assert.rejects(a,{name:'AbortError'});h.answer();
  assert.equal(readTile((await next).data).layers[signals].length,1);
  assert.equal(active.aborted,false);
  assert.equal(h.calls.length,3);
});

for(const steps of [[14,15],[16,13,14,15,16]]){
  test('Canvas: demand follows the newest selected tile at '+steps.join(' → '),async t=>{
    const h=testMap(t), loader=createFlatSourceLoader({protocols:h.protocols});
    const revision=source(signals), ready=Promise.withResolvers();
    const queue=createFlatTileRequests({concurrency:1,changed:ready.resolve,
      retain:({revision,canonical})=>h.api.retainTileRead(flatTileURL(revision,canonical)),
      load:({revision,canonical,controller})=>loader.load(revision,canonical,{controller})});
    t.after(queue.close);
    const select=z=>queue.update(new Map([['signals',{revision,tiles:[{key:String(z),
      canonical:coord(z),copies:[coord(z)]}]}]]));
    select(steps[0]);const active=await h.ready;
    for(const z of steps.slice(1))select(z);
    await tick();assert.equal(active.aborted,false);
    h.answer();await ready.promise;
    const {frame,errors}=queue.snapshot();
    assert.equal(errors.size,0);
    assert.equal(frame.get('signals').length,1);
    assert.equal(frame.get('signals')[0].tile.z,steps.at(-1));
    assert.equal(frame.get('signals')[0].vector.layer(signals)[0].properties.ref,'J20');
    assert.deepEqual(h.calls.map(x=>x.kind),['manifest','directory','pack']);
  });
}

test('no speculative read, no unrelated hold, and final withdrawal aborts the pack',async t=>{
  const h=testMap(t);
  const target=tile(signals,15);
  assert.equal(h.api.retainTileRead(target),undefined);
  assert.equal(h.calls.length,0);
  const c=new AbortController(),old=h.protocols.read({url:tile(signals,14)},c);
  const active=await h.ready;
  assert.equal(h.api.retainTileRead(target.replace('openrailwaymap.app','elsewhere.invalid')),undefined);
  assert.equal(h.api.retainTileRead(flatTileURL(source(signals),{x:0,y:0,z:15})),undefined);
  const release=h.api.retainTileRead(target);
  c.abort();await assert.rejects(old,{name:'AbortError'});await tick();
  assert.equal(active.aborted,false);
  release();release();assert.equal(active.aborted,true);
  assert.equal(h.calls.length,3);
});

test('warm directory: aborting a cold pack read immediately does not restart transport',async t=>{
  const h=testMap(t), url=tile(signals,15);
  const a=new AbortController(), first=h.protocols.read({url},a);
  const active=await h.ready;
  a.abort();await assert.rejects(first,{name:'AbortError'});
  assert.equal(active.aborted,true);
  const b=new AbortController(), cancelled=h.protocols.read({url},b);
  b.abort();await assert.rejects(cancelled,{name:'AbortError'});
  assert.equal(h.calls.length,3);
  h.answer();
  const result=await h.protocols.read({url},new AbortController());
  assert.equal(readTile(result.data).layers[signals].length,1);
  assert.deepEqual(h.calls.map(x=>x.kind),['manifest','directory','pack','pack']);
  assert.equal(h.api.retainTileRead(url),undefined);
  await h.protocols.read({url},new AbortController());
  assert.equal(h.calls.length,4);
});

test('Canvas: queued replacement releases on withdrawal and cannot start a late load',async t=>{
  const h=testMap(t), loader=createFlatSourceLoader({protocols:h.protocols});
  const revision=source(signals), calls=[];
  const queue=createFlatTileRequests({concurrency:1,
    retain:({revision,canonical})=>h.api.retainTileRead(flatTileURL(revision,canonical)),
    load:({revision,canonical,controller})=>{
      calls.push(canonical.z);return loader.load(revision,canonical,{controller});
    }});
  t.after(queue.close);
  const select=z=>queue.update(new Map([['signals',{revision,tiles:[{key:String(z),
    canonical:coord(z),copies:[coord(z)]}]}]]));
  select(14);const active=await h.ready;
  select(15);assert.equal(active.aborted,false);
  queue.update(new Map());
  assert.equal(active.aborted,true);
  h.answer();await tick();
  assert.deepEqual(calls,[14]);
  assert.equal(queue.snapshot().frame.size,0);
});

test('Canvas: invalid successor cannot reserve a running tile or retire the active plan',async t=>{
  let count=0;
  const q=createFlatTileRequests({load:async()=>({}),retain:()=>{count++;}});
  t.after(q.close);
  const row={key:'a',canonical:coord(14),copies:[coord(14)]};
  const select=tiles=>q.update(new Map([['x',{revision:source(track),tiles}]]));
  select([row]);
  assert.throws(()=>select([row,row]),/Duplicate/);
  assert.equal(count,0);await tick();
  assert.equal(q.snapshot().frame.get('x').length,1);
});
