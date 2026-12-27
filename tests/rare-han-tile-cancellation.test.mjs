import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as turn} from 'node:timers/promises';
import encode from 'vt-pbf';
import '../styles/pbf-utf8.mjs'; // Keep fixture encoding independent of the tested bundle.
import {createRareHanFonts} from '../styles/rare-han.mjs';
import {createSharedTileProtocols} from '../styles/shared-tile-protocols.mjs';
import {createFlatTileRequests} from '../styles/flat-tile-requests.mjs';
import {installLabelProtocols,readTile} from '../styles/tile-labels.mjs';

const fixture = (name) => Uint8Array.from(encode.fromGeojsonVt({rail:{features:[
 {id:42,type:2,geometry:[[[64,64],[2000,1500]]],tags:{id:42,name,'name:en':'Regular rail'}},
]}}, {version:2})).buffer;
const tiles=[
 ['stored rail','atlasrail://https://fixture.example/railway_line_high/14/10/20','atlasrail://https://fixture.example/railway_line_high/14/11/20','name'],
 ['stored POI','atlastext://https://fixture.example/poi/15/10/20','atlastext://https://fixture.example/poi/15/11/20','name'],
 ['localized basemap','atlasbase://local/https://fixture.example/world.pmtiles/12/10/20','atlasbase://local/https://fixture.example/world.pmtiles/12/11/20','atlas_name'],
 ['localized station','atlasstation://local/https://fixture.example/stations/13/10/20','atlasstation://local/https://fixture.example/stations/13/11/20','atlas_name'],
];
for(const [name,url,plain,key] of tiles) for(const reverse of [false,true]) {
 test(`${name}: ${reverse?'reversal':'outward pan'} drops only the consumer that left during rare-glyph loading`,async()=>{
  const forwarded=new Map(),counts=new Map(),fonts=[];
  const protocols=createSharedTileProtocols({forward:(scheme,fn)=>forwarded.set(scheme,fn)});
  const span=reverse?'\u{323C0}駅':'\u{31350}駅',expectedBlock=reverse?0x323:0x313;
  const bytes=(u)=>{const url=new URL(u.replace(/^pmtiles:/,'https:'));const x=Number(url.pathname.split('/').at(-2));counts.set(x,(counts.get(x)||0)+1);return x===10?fixture(span):fixture('Plain');};
  let release;const loading=new Promise(resolve=>{release=resolve;});
  let indexReads=0,sliceReads=0;
  class FontFace {
   constructor(_family,source){assert.match(source,new RegExp('/'+expectedBlock.toString(16)+'\\.woff2'));}
   load(){sliceReads++;return loading;}
  }
  const {ensure}=createRareHanFonts({root:'https://fixture.example/fonts/',FontFace,fonts:new Set(),
   fetcher:async()=>{indexReads++;return {ok:true,json:async()=>({blocks:[expectedBlock]})};}});
  const provider=installLabelProtocols(protocols,{tile:async p=>({data:bytes(p.url)})},async u=>({ok:true,status:200,arrayBuffer:async()=>bytes(u)}),{rareGlyphs:blocks=>{fonts.push([...blocks]);return ensure(blocks);}});
  const read=(url,controller,webgl)=>webgl?forwarded.get(url.split(':')[0])({url},controller):protocols.read({url},controller);
  const gone=new AbortController(),retained=new AbortController(),reason=new DOMException('Obsolete viewport tile','AbortError');
  let stale='pending',kept='pending';
  const leaving=read(url,gone,!reverse).then(()=>{stale='delivered';},error=>{stale=error;});
  await turn();
  const remaining=read(url,retained,reverse).then(result=>{kept='delivered';return result;});
  try{
   await turn();
   assert.deepEqual(fonts,[[expectedBlock],[expectedBlock]],'both consumers reach the same in-flight font');
   gone.abort(reason);
   const independent=await read(plain,new AbortController(),!reverse);
   assert.equal(readTile(independent.data).layers.rail.feature(0).properties[key],'Plain');
   await turn();
   assert.equal(stale,reason,'obsolete result rejects before the held shared font finishes');
   assert.equal(kept,'pending','the overlapping consumer still waits for its actual glyph');
   assert.equal(indexReads,1);assert.equal(sliceReads,1,'the shared font is neither cancelled nor started twice');
   release();
   const feature=readTile((await remaining).data).layers.rail.feature(0);
   assert.equal(feature.properties[key],span);
   assert.equal(feature.id,42);assert.equal(feature.type,2);
   assert.deepEqual(feature.loadGeometry().flat().map(({x,y})=>[x,y]),[[64,64],[2000,1500]]);
   assert.equal(counts.get(10),name==='localized basemap'?2:1,'provider cache coalesces the same physical URL');
   assert.equal(counts.get(11),1);
  }finally{release();await Promise.allSettled([leaving,remaining]);provider.dispose();}
 });
}

test('abort and synchronous font-loader failure both detach the tile cancellation listener',async()=>{
 const {getEventListeners}=await import('node:events');
 const {waitForTileGlyphs}=await import('../styles/rare-han.mjs');
 const blocks=new Set([0x2ec]),already=new AbortController(),rejected=new AbortController();
 already.abort();
 await assert.rejects(waitForTileGlyphs(()=>assert.fail('obsolete tile opened a font'),blocks,already.signal),{name:'AbortError'});
 await assert.rejects(waitForTileGlyphs(()=>{throw Error('fixture font failure');},blocks,rejected.signal),/fixture font failure/);
 assert.equal(getEventListeners(already.signal,'abort').length,0);
 assert.equal(getEventListeners(rejected.signal,'abort').length,0);
});

test('Canvas admits the newly visible rail tile while a retained tile shares the pending font',async()=>{
 const protocols=createSharedTileProtocols(),reads=[];
 let begin;const loading=new Promise(resolve=>{begin=resolve;});
 const provider=installLabelProtocols(protocols,{},async url=>{
  const x=Number(new URL(url).pathname.split('/').at(-2));reads.push(x);
  return {ok:true,status:200,arrayBuffer:async()=>fixture(x===12?'New visible rail':'\u{2EC08}線')};
 },{rareGlyphs:()=>loading});
 const queue=createFlatTileRequests({concurrency:2,load:async({canonical,controller})=>{
  const result=await protocols.read({url:`atlasrail://https://fixture.example/railway_line_high/14/${canonical.x}/20`},controller);
  return {vector:readTile(result.data)};
 }});
 const view=(...xs)=>new Map([['rail',{revision:'same-detail-level',tiles:xs.map(x=>{
  const canonical={x,y:20,z:14};return {key:`14/${x}/20`,canonical,copies:[{...canonical,wrap:0}]};
 })}]]);
 try{
  queue.update(view(10,11));await turn();
  assert.deepEqual(reads,[10,11]);
  queue.update(view(11,12));await turn();
  assert.deepEqual(reads,[10,11,12],'the obsolete tile cannot hold Canvas admission open');
  const first=queue.snapshot().frame.get('rail');
  assert.deepEqual(first.map(({tile,vector})=>[tile.x,vector.layers.rail.feature(0).properties.name]),[[12,'New visible rail']]);
  begin();await turn();
  assert.deepEqual(queue.snapshot().frame.get('rail').map(r=>r.tile.x).sort(),[11,12]);
 }finally{begin();queue.close();provider.dispose();}
});
