import assert from 'node:assert/strict';
import test from 'node:test';
import {projectProviderStationFrame as project} from './candidate/styles/provider-station-frame.mjs';
const A='atlas_station_points',P='standard_railway_text_stations',K='stations',Q='stationAnchor';
const descriptor={stationSha256:'a'.repeat(64),sha256:'b'.repeat(64),assembly:'current'};
const world=([lng,lat])=>[(lng+180)/360,(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2];
const fromWorld=(x,y,n=65536)=>[x/n*360-180,Math.atan(Math.sinh(Math.PI*(1-2*y/n)))*180/Math.PI];
const mod=(x,n)=>((x%n)+n)%n;
const tile=(wx,y,z=16)=>({z,x:mod(wx,2**z),worldX:wx,y});
const coords=fromWorld(32767.997,32000.5), anchor=fromWorld(32768.003,32000.5);
const row=(id='node-7',source=coords,visual=anchor,extra={})=>({id:99,type:1,extent:4096,paths:[[{x:1,y:1}]],properties:{id,name:'snapshot only',feature:'station',state:'present',atlas_source_version:3,atlas_source_lon:source[0],atlas_source_lat:source[1],atlas_served_stop:'node-123',atlas_anchor_lon:visual[0],atlas_anchor_lat:visual[1],atlas_anchor_snapshot:descriptor.stationSha256,atlas_anchor_generation:descriptor.sha256,atlas_visual_anchor_applied:true,...extra}});
const provider=(id,coord,t,properties={})=>{const [x,y]=world(coord),n=2**t.z,wx=t.worldX??t.x;
 let px=x*n;px+=Math.round((wx-px)/n)*n;return {id:1,type:1,extent:4096,paths:[[{x:Math.round((px-wx)*4096),y:Math.round((y*n-t.y)*4096)}]],properties:{id,name:'provider',atlas_name:'Current language',atlas_language:'en',feature:'station',state:'present',...properties}}};
const packed=(t,fs,l=P)=>({tile:t,vector:{layer:name=>name===l?fs:name==='unrelated'?[{id:11}]:[]}});
const frame=(items,anchors=[row()])=>new Map([[K,items],[Q,anchors.length?[packed(tile(32768,32000),anchors,A)]:[]]]);
const camera={zoom:17.3};
const projectedRows=f=>f.get(K).flatMap(e=>e.vector.layer(P).map(r=>({tile:e.tile,r})));
const canonical=({r})=>{let p=r.paths[0][0];return p.x>=0&&p.y>=0&&p.x<r.extent&&p.y<r.extent;};
const close=(a,b)=>Math.abs(a-b)<1e-7;
test('same source typed identity transfers exact provider object, name, and mapped coordinate; crossing tile draws one canonical plus buffer',()=>{
 const t=tile(32767,32000),t2=tile(32768,32000),f=provider('node-7-train-station',coords,t,{osm_version:3,'name:mn-Mong':'ᠲᠠᠪᠤᠨ'}),buf=provider('node-7-train-station',coords,t2,{osm_version:3,'name:mn-Mong':'ᠲᠠᠪᠤᠨ'});
 const original=frame([packed(t,[f]),packed(t2,[buf])]); const fresh=project(original,camera,descriptor);
 const rows=projectedRows(fresh),own=rows.filter(canonical);
 assert.equal(own.length,1);assert.equal(own[0].tile.worldX,32768);assert.equal(own[0].r.properties,f.properties);
 assert.equal(rows.length,2);assert(rows.every(x=>x.r.atlasStationProjection?.versionVerified===true));
 assert.deepEqual(own[0].r.atlasStationProjection.mapped,coords);assert.deepEqual(own[0].r.atlasStationProjection.visual,anchor);
 assert.equal(original.get(K)[0].vector.layer(P)[0],f);assert.equal(f.atlasStationProjection,undefined);
 assert.deepEqual(fresh.get(K)[0].vector.layer('unrelated'),[{id:11}]);
});
test('destination absent: synthesize only geometry for visible draw, never provider data',()=>{
 const t=tile(32767,32000);let orig=frame([packed(t,[provider('node-7-train-station',coords,t)])]);
 const got=project(orig,camera,descriptor);let own=projectedRows(got).filter(canonical)[0];assert.equal(own.tile.worldX,32768);
 assert.equal(own.r.atlasStationProjection.versionVerified,false);assert.equal(own.r.atlasStationProjection.providerVersion,null);
 assert.equal(got.get(K).find(x=>x.tile.worldX===32768).vector.layer('unrelated').length,0);
 assert.equal(orig.get(K).length,1);
});
test('no anchor, bad generation, no mapped witness, bad version, class mismatch and malformed ID each retains original frame',()=>{
 const t=tile(32767,32000),f=provider('node-7-train-station',coords,t);
 const cases=[
  [f,[]],[f,[row(undefined,coords,anchor,{atlas_anchor_generation:'c'.repeat(64)})]],
  [provider('node-7-train-station',fromWorld(32767.980,32000.5),t),[row()]],
  [provider('node-7-train-station',coords,t,{osm_version:4}),[row()]],
  [provider('node-7-train-station',coords,t,{feature:'halt'}),[row()]],
  [provider('node-7-train station',coords,t),[row()]],
  [provider('way-7-train-station',coords,t),[row()]],
  [f,[row(undefined,coords,anchor,{atlas_visual_anchor_applied:false})]],
  [f,[row(),row(undefined,coords,fromWorld(32768.005,32000.5))]],
 ];
 for(const [r,a] of cases){let input=frame([packed(t,[r])],a);assert.equal(project(input,camera,descriptor),input);}
});
test('distinct same-name node and way remain; provider data remains authoritative during language change',()=>{
 const t=tile(32767,32000),a=provider('node-7-train-station',coords,t),b=provider('way-7-train-station',coords,t);
 let orig=frame([packed(t,[a,b])]);let out=project(orig,camera,descriptor),rows=projectedRows(out).filter(canonical);assert.equal(rows.length,2);
 assert.equal(rows.find(x=>x.r.properties.id===b.properties.id).r,b);
 const c=provider(a.properties.id,coords,t,{atlas_name:'Таван ᠲᠠᠪᠤᠨ',atlas_language:'local'});
 let after=project(frame([packed(t,[c])]),camera,descriptor);
 assert.equal(projectedRows(after).filter(canonical)[0].r.properties,c.properties);
});
test('duplicate buffered source without canonical owner never manufactures marker',()=>{
 const t=tile(32768,32000);let input=frame([packed(t,[provider('node-7-train-station',coords,t)])]);
 assert.equal(project(input,camera,descriptor),input);
});
test('conflicting provider snapshot prevents partial relocation',()=>{
 const t=tile(32767,32000);let input=frame([packed(t,[provider('node-7-train-station',coords,t),provider('node-7-train-metro-station',fromWorld(32767.980,32000.5),t)])]);
 assert.equal(project(input,camera,descriptor),input);
});
test('dateline ownership and two world copies remain distinct',()=>{
 const s=fromWorld(65535.997,32000.5),v=fromWorld(.003,32000.5),ts=[tile(65535,32000),tile(-1,32000),tile(65536,32000),tile(0,32000)];
 let input=frame(ts.map(t=>packed(t,[provider('node-7-train-station',s,t)])),[row('node-7',s,v)]);
 let actual=projectedRows(project(input,camera,descriptor)).filter(canonical);
 assert.deepEqual(actual.map(x=>x.tile.worldX).sort((a,b)=>a-b),[0,65536]);
 assert(actual.every(x=>close(x.r.paths[0][0].x,.003*4096)));
});
test('lower zoom and disabled descriptor leave exact inputs',()=>{
 const t=tile(32767,32000),input=frame([packed(t,[provider('node-7-train-station',coords,t)])]);
 assert.equal(project(input,{zoom:11.9},descriptor),input);
 assert.equal(project(input,camera,null),input);
});
import {supplementProviderStationPlan as supplement} from './candidate/styles/provider-station-frame.mjs';
const pl=t=>({key:t.z+'/'+t.x+'/'+t.y,canonical:{x:t.x,y:t.y,z:t.z},copies:[t]});
test('cold visible anchor admits exact offscreen provider owner, not a batch of neighbors; dedup and retirement',()=>{
 const visualTile=tile(32768,32000),originalTile=tile(32767,32000);
 const projection={tiles:[pl(visualTile)]},p={tiles:[pl(visualTile)],revision:{}};
 const prior=frame([],[row()]);
 const projectedCamera={width:640,height:480,tileTransform:()=>[512,0,0,512,0,0]};
 let next=supplement(p,projection,prior,projectedCamera,descriptor);
 assert.deepEqual(next.map(x=>x.key),[pl(visualTile).key,pl(originalTile).key]);
 assert.deepEqual(supplement({tiles:next,revision:{}},projection,prior,projectedCamera,descriptor),next);
 assert.deepEqual(supplement(p,{tiles:[pl(tile(32769,32000))]},prior,projectedCamera,descriptor),p.tiles);
 assert.deepEqual(supplement(p,projection,prior,projectedCamera,descriptor,1),p.tiles);
 assert.deepEqual(supplement(p,projection,prior,{...projectedCamera,tileTransform:()=>[512,0,0,512,2000,0]},descriptor),p.tiles);
});
test('supplemental source does not expose unrelated offscreen provider points or fake ready tiles',()=>{
 const t=tile(32767,32000),f=provider('node-7-train-station',coords,t),other=provider('way-77-train-station',coords,t);
 let input=frame([{...packed(t,[f,other]),atlasSupplemental:true}]);
 const got=project(input,camera,descriptor);
 assert(projectedRows(got).every(x=>x.r.properties.id===f.properties.id));
 assert.equal(got.get(K)[0].vector.layer('unrelated').length,0);
 let invalid=frame([{...packed(t,[other]),atlasSupplemental:true}]);
 assert.equal(project(invalid,camera,descriptor).get(K).length,0);
});
