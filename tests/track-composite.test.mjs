import test from 'node:test';
import assert from 'node:assert/strict';
import encode from 'vt-pbf';
import {countTile} from '../styles/track-tiles.mjs';

const rail='railway_line_high', area='standard_railway_grouped_station_areas', station='standard_railway_text_stations';
const bytes=layers=>{const b=encode.fromGeojsonVt(Object.fromEntries(Object.entries(layers).map(([name,features])=>[name,{features}])),{version:2,extent:4096});return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);};
const way=(id,y)=>({type:2,tags:{id,feature:'rail'},geometry:[[[-64,y],[2048,y],[4160,y]]]});
const point=(id,x,y)=>({type:1,tags:{id,feature:'station',station:'train',name:'Alpha'},geometry:[[x,y]]});
const polygon=(id)=>({type:3,tags:{id},geometry:[[[0,1900],[4096,1900],[4096,2100],[0,2100],[0,1900]]]});
const tracks=[way('a',2000),way('b',2008)], y=8192;
const tile=data=>({dx:0,dy:0,data});

test('a buffered running track crossing a tile needs no interior vertex',()=>{
 const count=(features,context={})=>countTile({tiles:[tile(bytes({[rail]:features}))],...context},y).points;
 const segment=(a,b)=>({...tracks[0],geometry:[[a,b]]});
 for(const [a,b] of [
  [[-64,2000],[4160,2000]], [[2000,4160],[2000,-64]], [[4160,-64],[-64,4160]],
  [[-64,420],[420,-64]], [[0,-64],[0,4160]], [[-64,0],[4160,0]],
 ]){
  const mid=a.map((v,i)=>(v+b[i])/2);
  const reference=count([{...tracks[0],geometry:[[a,mid,b]]}]);
  assert.ok(reference.length&&reference.every(p=>p.tracks===1));
  assert.deepEqual(count([segment(a,b)]),reference);
 }
 const through=tracks.map(t=>({...t,geometry:t.geometry.map(([a,,b])=>[a,b])}));
 const running=count(through);
 assert.ok(running.length&&running.every(p=>p.tracks===2));
 assert.deepEqual(running,count(tracks));
 const areas=bytes({[area]:[polygon('area')]});
 assert.deepEqual(count(through,{areas}),[]);
 const stations=bytes({[station]:[point('station',2048,2000)]});
 assert.deepEqual(count(through,{areas,stations}).map(p=>[p.station,p.tracks]),[[true,2]]);
 for(const service of ['siding','spur','yard','crossover']){
  assert.deepEqual(count(through.map(t=>({...t,tags:{...t.tags,service}}))),[]);
 }
});

test('track-count tiles exclude outside parts, lower and right edges, and corner grazes',()=>{
 for(const geometry of [
  [[[-64,4096],[4160,4096]]], [[[4096,4160],[4096,-64]]],
  [[[-64,64],[64,-64]]], [[[-64,50],[50,-64]]],
  [[[-64,2000],[-1,2000]],[[4097,2000],[4160,2000]]],
 ]){
  const data=bytes({[rail]:[{...tracks[0],geometry}]});
  assert.deepEqual(countTile({tiles:[tile(data)]},y).points,[]);
 }
});

test('track counts consume only logical rail, station-area and station-point layers of composite bytes',()=>{
 const plainRail=bytes({[rail]:tracks}),plainArea=bytes({[area]:[polygon('area')]}),plainStation=bytes({[station]:[point('station',2048,2000)]});
 const expected=countTile({tiles:[tile(plainRail)],areas:plainArea,stations:plainStation},y);
 assert.deepEqual(expected.points.map(p=>[p.tracks,p.station]),[[2,true]],'positive station count is exercised');
 // Put unrelated layers first, with colliding IDs and plausible geometry.
 const combinedRail=bytes({railway_text_km:[way('extra',2040)],[rail]:tracks});
 const combinedStation=bytes({
  standard_station_entrances:[point('station',1000,1000)],
  standard_railway_grouped_stations:[point('group',3000,1000)],
  standard_interlocking:[polygon('unrelated-area')],
  [area]:[polygon('area')],[station]:[point('station',2048,2000)],
 });
 assert.deepEqual(countTile({tiles:[tile(combinedRail)],areas:combinedStation,stations:combinedStation},y),expected);
 const running=countTile({tiles:[tile(plainRail)]},y);
 assert.ok(running.points.length>0,'positive running-track counts are exercised');
 const unrelated=bytes({standard_station_entrances:[point('entrance',2048,2000)],standard_interlocking:[polygon('box')]});
 assert.deepEqual(countTile({tiles:[tile(combinedRail)],areas:unrelated,stations:unrelated},y),running,
  'missing logical station layers must not fall back to other composite geometry');
 const supplementaryOnly=bytes({railway_text_km:tracks});
 assert.deepEqual(countTile({tiles:[tile(supplementaryOnly)]},y).points,[],
  'a transport-valid supplementary-only MVT is not railway geometry');
});

test('station counts check each whole service role on both point and area stations',()=>{
 const areas=bytes({[area]:[polygon('area')]}), stations=bytes({[station]:[point('station',2048,2000)]});
 const role=(id,y,service)=>{
  const line=way(id,y);
  line.tags.service=service;
  return line;
 };
 // Both ordering and padding vary. A siding without an excluded role can be a platform track.
 const control=[...tracks,role('loop',2016,'siding'),role('other',2024,'siding;passing_loop')];
 const candidate=[...control,role('mixed',2032,'siding;yard'),role('spur',2040,' SPUR ; siding '),
  role('move',2048,'siding;;CROSSOVER;'),role('several',2056,'yard;spur')];
 const read=(ways,context={})=>countTile({tiles:[tile(bytes({[rail]:ways}))],...context},y).points;
 const running=read(candidate);
 assert.ok(running.length&&running.every(p=>p.tracks===2&&!p.station));
 for(const context of [{stations},{areas,stations}]){
  const reference=read(control,context);
  assert.deepEqual(reference.filter(p=>p.station).map(p=>[p.tracks,p.station]),[[4,true]]);
  assert.deepEqual(read(candidate,context),reference);
  assert.deepEqual(read(candidate.slice(control.length),context),[]);
  assert.deepEqual(read([role('similar',2000,'siding;shipyard'),role('other',2016,'spur_loop')],context)
   .map(p=>p.tracks),[2],'do not infer a role from a fragment');
 }
});

test('excluded service lists cannot seed station measurements or contribute to a neighbour',async()=>{
 const {stationTracks}=await import('../styles/track-count.mjs');
 const asLine=(service,y=0)=>({group:'rail',service,parts:[[[0,y],[400,y]]]});
 const zone={inside:()=>true};
 for(const excluded of ['spur','yard','crossover']){
  for(const service of [excluded,'siding;'+excluded,excluded+';siding',' '+excluded.toUpperCase()+' ']){
   assert.deepEqual(stationTracks([asLine(service)], [zone],1),[null],service);
   const neighbours=stationTracks([asLine('siding'),asLine(service,5)], [zone],1);
   assert.deepEqual(neighbours.map(p=>p.tracks),[1],service);
  }
 }
});
