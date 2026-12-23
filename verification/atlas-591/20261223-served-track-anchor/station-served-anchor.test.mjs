import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {stationPoint} from './station-point.mjs';
import {stationAnchorIndex,resolveStationAnchor} from './station-served-anchor.mjs';
const fixtures=['tavan','tolgoit'].map(n=>[n,JSON.parse(fs.readFileSync(new URL(n+'.json',import.meta.url)))]);
const get=(f,type,id)=>f.elements.find(e=>e.type===type&&e.id===id);
const source=f=>stationPoint(get(f,'node',f.station));
const resolve=(f,record=source(f),snapshotId='osm-bounded-20261223')=>resolveStationAnchor(record,stationAnchorIndex(f.elements),{snapshotId});
const copy=f=>structuredClone(f);
for(const [n,f] of fixtures){
 const expected={tavan:591658179,tolgoit:1446927311}[n];
 test(n+' source marker is off the explicitly mapped rail node',()=>{
  const s=source(f),stop=get(f,'node',f.stop),track=get(f,'way',expected);
  assert.notDeepEqual([s.lon,s.lat],[stop.lon,stop.lat]);
  assert.equal(track.nodes.includes(f.station),false);
  assert.ok(track.nodes.includes(f.stop));
  assert.equal(s.id,'node-'+f.station);
 });
 test(n+' exact source identity preserved; actual relation resolves served rail anchor',()=>{
  const s=source(f),result=resolve(f),stop=get(f,'node',f.stop);
  assert.equal(result.state,'verified');
  assert.equal(result.anchor.id,'node-'+f.stop);
  assert.deepEqual([result.anchor.lon,result.anchor.lat],[stop.lon,stop.lat]);
  assert.deepEqual(result.source,{id:s.id,lon:s.lon,lat:s.lat,version:s.osm_version});
  assert.deepEqual(result.anchor.areas.map(x=>x.id),['relation-'+f.area]);
  assert.deepEqual(result.anchor.tracks.map(x=>x.id),['way-'+expected]);
  assert.equal(result.anchor.tracks[0].service,'siding');
  assert.deepEqual(source(f),s);
 });
 test(n+' conflicting nearest track never selected without topology',()=>{
  const c=copy(f),s=source(c),stop=get(c,'node',c.stop);
  c.elements.push({type:'way',id:999999999,version:1,tags:{railway:'rail'},nodes:[1,2],
   geometry:[{lon:s.lon-0.0002,lat:s.lat},{lon:s.lon+0.0002,lat:s.lat}]});
  assert.equal(resolve(c).anchor.id,'node-'+stop.id);
  c.elements=c.elements.filter(e=>e.type!=='relation');
  assert.equal(resolve(c).state,'unresolved');
  assert.equal(resolve(c).anchor,null);
 });
 test(n+' missing stop / stale topology / conflicting revision fails closed',()=>{
  for(const change of [
    c=>{c.elements=c.elements.filter(e=>e.id!==c.stop||e.type!=='node')},
    c=>{const w=get(c,'way',expected);w.nodes=w.nodes.map(id=>id===c.stop?321:id)},
    c=>{get(c,'way',expected).geometry=get(c,'way',expected).geometry.map(p=>({...p,lat:p.lat+0.00001}))},
    c=>{get(c,'way',expected).tags.railway='disused'},c=>{get(c,'relation',c.area).version=undefined},
    c=>{get(c,'node',c.stop).tags.train='no';get(c,'node',c.stop).tags.bus='yes';delete get(c,'node',c.stop).tags.railway}
  ]){const c=copy(f);change(c);assert.equal(resolve(c).anchor,null);}
  assert.equal(resolve(f,{...source(f),osm_version:source(f).osm_version+1}).anchor,null);
  assert.equal(resolve(f,source(f),'').anchor,null);
  assert.equal(resolve(f,{...source(f),lat:source(f).lat+0.0001}).anchor,null);
 });
 test(n+' another explicit mapped stop position produces ambiguity, regardless of name or distance',()=>{
  const c=copy(f),s=get(c,'node',c.stop),id=999999998;
  const p={...s,id,lon:s.lon+0.0001,tags:{...s.tags,name:s.tags.name}};
  c.elements.push(p,{type:'way',id:999999997,version:2,tags:{railway:'rail'},nodes:[id,99],geometry:[p,{lon:p.lon+0.0001,lat:p.lat}]});
  get(c,'relation',c.area).members.push({type:'node',ref:id,role:'stop'});
  const r=resolve(c);assert.equal(r.state,'ambiguous');assert.equal(r.anchor,null);
  assert.deepEqual(r.candidateIds,['node-'+c.stop,'node-'+id].sort());
 });
 test(n+' same numeric ID but wrong object type does not associate',()=>{
  const c=copy(f);get(c,'relation',c.area).members.find(m=>m.ref===c.station).type='way';
  assert.equal(resolve(c).anchor,null);
 });
 test(n+' adjacent station sharing stop area is deliberately unresolved',()=>{
  const c=copy(f),s=get(c,'node',c.station),id=999999995;
  c.elements.push({...s,id});
  get(c,'relation',c.area).members.push({type:'node',ref:id,role:''});
  assert.equal(resolve(c).anchor,null);
 });
 test(n+' station node actually on two contiguous rail ways may keep one identical coordinate',()=>{
  const c=copy(f),s=get(c,'node',c.station);c.elements=c.elements.filter(e=>e.type!=='relation');
  c.elements.push(...[999999991,999999992].map((id,i)=>({type:'way',id,version:2,tags:{railway:'rail'},nodes:[c.station,100+i],geometry:[s,{lon:s.lon+(i?1:-1)*0.001,lat:s.lat}]})));
  assert.equal(resolve(c).anchor.id,'node-'+c.station);
  assert.equal(resolve(c).anchor.tracks.length,2);
 });
}
