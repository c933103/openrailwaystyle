import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {stationPoint} from '../scripts/station-point.mjs';
import {buildServedTrack} from '../scripts/station-anchors/served-track.mjs';
const fixtures=['tavan','tolgoit'].map(n=>[n,JSON.parse(readFileSync(new URL('./fixtures/station-anchors/'+n+'.json',import.meta.url)))]);
const find=(f,type,id)=>f.elements.find(x=>x.type===type&&x.id===id);
const record=(f,mode='train')=>{const e=find(f,'node',f.station);const actual=stationPoint(e);return {...actual,station:mode}};
async function build(f,stations=[record(f)]){return (await buildServedTrack(stations,f.elements.filter(x=>x.type==='relation'),async function*(refs){yield* f.elements.filter(x=>x.type==='node'&&refs.has(x.id))},async function*(refs){yield* f.elements.filter(x=>x.type==='way'&&x.nodes.some(n=>refs.has(n)))})).results}
for(const [name,raw] of fixtures){
 test(name+' actual explicit station/stop/serving way',async()=>{const rows=await build(raw);assert.equal(rows[0].state,'explicit');assert.equal(rows[0].stopId,'node-'+raw.stop);assert.deepEqual(rows[0].railWayIds,['way-'+(name==='tavan'?591658179:1446927311)])});
 test(name+' same stop area includes two separate same-mode mapped stations, not proof both share the stop',async()=>{
  let f=structuredClone(raw),r=record(f),other={...r,id:'node-99999999',lat:r.lat+.0001};find(f,'relation',f.area).members.push({type:'node',ref:99999999,role:''});let rows=await build(f,[r,other]);assert.equal(rows.length,2);assert.ok(rows.every(x=>x.state!=='explicit'),JSON.stringify(rows));
 });
 test(name+' wrong mode cannot claim train stop',async()=>{assert.notEqual((await build(raw,[record(raw,'subway')]))[0].state,'explicit')});
 test(name+' distinct mode station and explicit different stop in the same stop area',async()=>{
 let f=structuredClone(raw),r=record(f),other={...r,id:'node-99999999',station:'subway',lat:r.lat+.0001};find(f,'relation',f.area).members.push({type:'node',ref:99999999,role:''},{type:'node',ref:99999998,role:'stop'});f.elements.push({type:'node',id:99999998,version:1,lat:r.lat+.0002,lon:r.lon,tags:{public_transport:'stop_position',subway:'yes'}},{type:'way',id:99999997,version:1,tags:{railway:'subway'},nodes:[1,99999998,2]});let rows=await build(f,[r,other]);assert.equal(rows.find(x=>x.stationId===r.id).stopId,'node-'+f.stop);assert.equal(rows.find(x=>x.stationId===other.id).stopId,'node-99999998');assert.ok(rows.every(x=>x.state==='explicit'),JSON.stringify(rows));
 });
 test(name+' unknown sibling station cannot establish a unique explicit claim',async()=>{
 let f=structuredClone(raw),r=record(f),other={...r,id:'node-99999999',station:'unknown'};find(f,'relation',f.area).members.push({type:'node',ref:99999999,role:''});assert.ok((await build(f,[r,other])).every(x=>x.state!=='explicit'));
 });
 test(name+' unresolved mode-less stop position is not silently ignored',async()=>{
 let f=structuredClone(raw),r=record(f);find(f,'relation',f.area).members.push({type:'node',ref:99999998,role:'stop'});f.elements.push({type:'node',id:99999998,version:1,lat:r.lat+.0002,lon:r.lon,tags:{public_transport:'stop_position'}});assert.equal((await build(f))[0].state,'incomplete');
 });
 test(name+' no known mode is not evidence',async()=>{assert.notEqual((await build(raw,[record(raw,'unknown')]))[0].state,'explicit')});
 test(name+' no proof when explicit stop node is missing',async()=>{let f=structuredClone(raw);f.elements=f.elements.filter(x=>!(x.type==='node'&&x.id===f.stop));assert.equal((await build(f))[0].state,'incomplete')});
 test(name+' unrelated closer rail cannot replace explicit node membership',async()=>{let f=structuredClone(raw);f.elements.push({type:'way',id:99999997,version:1,tags:{railway:'rail'},nodes:[1,2]});assert.deepEqual((await build(f))[0].railWayIds,['way-'+(name==='tavan'?591658179:1446927311)])});
}

for(const [stationMode,stopMode,railway] of [['tram','light_rail','light_rail'],['light_rail','tram','tram']]){
 test('existing compatible '+stationMode+' / '+stopMode+' semantics retained',async()=>{
  const f=structuredClone(fixtures[0][1]),r=record(f,stationMode);
  const node=find(f,'node',f.stop);delete node.tags.train;node.tags[stopMode]='yes';
  const way=f.elements.find(e=>e.type==='way'&&e.nodes.includes(f.stop));way.tags.railway=railway;
  assert.equal((await build(f,[r]))[0].state,'explicit');
 });
}
