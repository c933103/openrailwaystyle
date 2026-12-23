import test from 'node:test';import assert from 'node:assert/strict';import {performance} from 'node:perf_hooks';import {writeFile,readFile} from 'node:fs/promises';import {resolve,join} from 'node:path';
import {VectorTile} from '@mapbox/vector-tile';import Pbf from 'pbf';
import {indexParentRows,encodeChildTile} from '../candidate/styles/station-virtual-tiles.mjs';
import {indexParentRows as sorted} from '../candidate/styles/station-virtual-tiles-sorted-experiment.mjs';
import {indexParentRows as fixed} from '../candidate/styles/station-virtual-tiles-z11-baseline.mjs';
import {prepareStationProjectionReader} from '../candidate/styles/station-projection-loader.mjs';
const r=JSON.parse(await readFile('release-results.json')),root=new URL('https://atlas.example/data/station-projections/'),canonicalRoot=new URL('https://atlas.example/data/station-points/'),site=resolve('fixtures/test-run/siteB/data/station-projections');
function rows(bytes,z,x,y){const layer=new VectorTile(new Pbf(new Uint8Array(bytes))).layers.atlas_station_points;if(!layer)return [];
 return Array.from({length:layer.length},(_,i)=>{const f=layer.feature(i);return {p:f.properties,coord:f.toGeoJSON(x,y,z).geometry.coordinates};});}
const tileAt=([lon,lat],z)=>[z,Math.floor((lon+180)/360*2**z),Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*2**z)];
const area=JSON.parse(await readFile('fixtures/genA/case.json'));const result={};
test('detail max zoom is explicit and exact served-track points retain subpixel error at z17.3',async()=>{
 const accesses=[];const fetcher=async url=>{const p=new URL(url).pathname.slice(root.pathname.length);accesses.push(p);try{return new Response(await readFile(join(site,p)))}catch{return new Response(null,{status:404})}};
 const base=await prepareStationProjectionReader({root,canonicalRoot,receipt:r.A,canonicalBinding:{stationSha256:area.receipt.stationSha256,assembly:area.receipt.assembly},fetcher}),fine=await prepareStationProjectionReader({root,canonicalRoot,receipt:r.A,canonicalBinding:{stationSha256:area.receipt.stationSha256,assembly:area.receipt.assembly},fetcher,detailPrecision:true});
 assert.equal(base.source.maxzoom,11);assert.equal(fine.source.maxzoom,18);assert.equal(fine.source.minzoom,12);assert.notEqual(base.source.tiles[0],fine.source.tiles[0]);
 const xy=([lon,lat],z)=>[(lon+180)/360*512*2**z,(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*512*2**z];
 const delta=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
 result.points=[];
 for(const key of ['tavan','tolgoit']){
  const s=area.stations[key],oldTile=tileAt(s.anchor,11),newTile=tileAt(s.anchor,17);
  const before=rows(await base.read(...oldTile),...oldTile).find(x=>x.p.id===s.id),after=rows(await fine.read(...newTile),...newTile).find(x=>x.p.id===s.id);
  assert(before?.p.atlas_visual_anchor_applied&&after?.p.atlas_visual_anchor_applied);
  const expected=xy(s.anchor,17.3),old=delta(expected,xy(before.coord,17.3)),candidate=delta(expected,xy(after.coord,17.3));
  assert(candidate<.08);assert(candidate<old);
  result.points.push({key,old,candidate,sourceToServedError:delta(expected,xy(s.source,17.3))});
 }
 await assert.rejects(base.read(...tileAt(area.stations.tavan.anchor,17)),/Invalid/);
 const k=tileAt(area.stations.tavan.anchor,17).join('/'),fineURL='stationprojectiontiles://'+r.A.manifestSHA256+'/detail18/'+k;
 const sameRequest=await fine.request({url:fineURL});assert(sameRequest.data.byteLength>0);
 await assert.rejects(base.request({url:fineURL}),/precision mismatch|Invalid/);
 await assert.rejects(fine.request({url:'stationprojectiontiles://'+r.B.manifestSHA256+'/detail18/'+k}),/generation/);
 await assert.rejects(fine.request({url:'stationprojectiontiles://'+r.A.manifestSHA256+'/'+k}),/precision/);
 await assert.rejects(fine.request({url:fineURL+'?r=1'}),/Invalid/);
 await assert.rejects(fine.read(...tileAt(area.stations.tavan.anchor,11)),/Invalid/);
 // The nearby same-name unverified station is never promoted into the
 // precision source from its quantized parent. Its normal provider is retained.
 const edgeBase=tileAt([.915,5],11),edgeDetail=tileAt([.915,5],17);
 const same=rows(await fine.read(...edgeDetail),...edgeDetail);assert(same.every(x=>x.p.atlas_visual_anchor_applied===true));assert(!same.some(x=>x.p.id==='node-201'));
 const legacy=rows(await base.read(...edgeBase),...edgeBase);assert(legacy.some(x=>x.p.id==='node-201'));

 // No new physical precision data; both readers use the retained content-addressed bundle.
 const members=accesses.filter(x=>x.startsWith('members/'));assert.equal(new Set(members).size,2);result.memberReads=members.length;console.log(result.points);
});
test('fixed coarse grid and sorted index encodings equal full scans across dense, empty, boundary, multiple zoom tiers',()=>{
 let state=123456;const rnd=()=>((state=(state*1664525+1013904223)>>>0)/2**32);
 const dense=Array.from({length:20000},(_,i)=>({id:i+1,point:[50+rnd()*1.025-.0125,40+rnd()*1.025-.0125],tags:{id:'node-'+(i+1),name:'𨋢 ᠲᠠᠪᠤᠨ',feature:'station',state:'present'}}));
 const coords=Array.from({length:140},(_,i)=>{const z=[8,9,10,11,12,14,17][i%7],s=2**(z-7);return [z,50*s+Math.floor(rnd()*s),40*s+Math.floor(rnd()*s)];});
 const edge={id:30001,point:[50.5-1/8192/64,40.5+1/8192/64],tags:{id:'node-30001',name:'edge'}};dense.push(edge);
 for(const z of [8,11,14,17,18]){const s=2**(z-7);coords.push([z,50.5*s,40.5*s],[z,50.5*s-1,40.5*s-1]);}
 const a=performance.now(),idx=indexParentRows(dense,7),indexMs=performance.now()-a;
 const old=fixed(dense,7), sortedIndex=sorted(dense,7);
 result.benchmark={rows:dense.length,children:coords.length,indexMs,cycles:[]};
 for(const order of [['scan','index','sorted'],['index','sorted','scan'],['sorted','scan','index']]){
  const values={};
  for(const mode of order){const t=performance.now();let bytes=0,candidates=0;const buffers=[];for(const [z,x,y] of coords){const subset=mode==='scan'?dense:mode==='sorted'?sortedIndex.forTile(z,x,y):idx.forTile(z,x,y);const buf=encodeChildTile(subset,z,x,y,7);buffers.push(Buffer.from(buf));candidates+=subset.length;bytes+=buf.byteLength;}values[mode]={ms:performance.now()-t,bytes,candidates,buffers};}
  for(let i=0;i<coords.length;i++){assert.deepEqual(values.scan.buffers[i],values.index.buffers[i]);assert.deepEqual(values.scan.buffers[i],values.sorted.buffers[i]);}
  for(const v of Object.values(values))delete v.buffers;
  result.benchmark.cycles.push(values);
 }
 // Existing low-zoom index remains byte-identical on its supported range.
 for(const [z,x,y] of coords.filter(t=>t[0]<=11))assert.deepEqual(Buffer.from(encodeChildTile(old.forTile(z,x,y),z,x,y,7)),Buffer.from(encodeChildTile(idx.forTile(z,x,y),z,x,y,7)));
 console.log(result.benchmark);
});
test('persist precision evidence',async()=>{await writeFile('precision-results.json',JSON.stringify(result,null,2)+'\n')});
