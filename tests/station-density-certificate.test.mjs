import assert from 'node:assert/strict';
import {measureWebglStationGrowth as candidate} from '../styles/station-world.mjs';
import {viewportStationGrowth,stationGrowthIdentity} from '../styles/map-model.mjs';
const old=(map,layers,z)=>{
  if(!map.isSourceLoaded('stationWorld')||map.getLayoutProperty('station-world-dots','visibility')==='none'||tile.state!=='loaded')return 1;
  const hits=map.queryRenderedFeatures([[-48,-48],[848,648]],{layers:layers.map(l=>l.id)});
  const rows=hits.map(hit=>{const p=map.project(hit.geometry.coordinates);return {id:stationGrowthIdentity(hit,p.x,p.y),x:p.x,y:p.y};});
  return viewportStationGrowth(rows,800,600);
};
const layer={id:'station-world-dots',type:'circle',source:'stationWorld',sourceLayer:'points',minzoom:3,maxzoom:12};
const point=(id,x,y,type='node')=>({source:'stationWorld',properties:{osm_type:type,osm_id:String(id)},geometry:{type:'Point',coordinates:[x,y]}});
const basic=()=>[point(1,100,100),point(1,105,100,'way'),point(5,700,500)];
let raw=basic(),rows=basic(),zoom=8.5,shift=0,pitch=0,projection='mercator',loaded=true,visible=true,calls=[];
let source={},tile={state:'loaded',tileID:{wrap:0},latestFeatureIndex:{rawTileData:{}},querySourceFeatures(result,{sourceLayer}){assert.equal(sourceLayer,'points');calls.push('raw');result.push(...raw)}};
const manager={getIds:()=>[0],getTileByID:()=>tile,getSource:()=>source};
const map={style:{tileManagers:{stationWorld:manager}},getSource:()=>source,isSourceLoaded:()=>loaded,getProjection:()=>({type:projection}),getPitch:()=>pitch,getLayoutProperty:()=>visible?'visible':'none',getCanvas:()=>({clientWidth:800,clientHeight:600,getBoundingClientRect:()=>({width:800,height:600})}),project:([x,y])=>({x:x+shift,y}),queryRenderedFeatures:(bounds)=>{let [lo,hi]=bounds;calls.push(hi[0]-lo[0]);return rows.filter(f=>{let {x,y}=map.project(f.geometry.coordinates);return x>=lo[0]&&x<=hi[0]&&y>=lo[1]&&y<=hi[1]});}};
const match=()=>assert.equal(candidate(map,[layer],zoom),old(map,[layer],zoom));
const reload=()=>tile.latestFeatureIndex={rawTileData:{}};
assert.equal(candidate(map,[layer],zoom),1);assert(calls.includes('raw'));
calls=[];shift=5;assert.equal(candidate(map,[layer],zoom),1);assert(calls[0]<25);assert(!calls.includes('raw'));
rows.push(point(1,400,300));raw.push(point(1,400,300));reload();
assert.equal(old(map,[layer],zoom),1.8);match();
rows=basic();raw=basic();reload();match();
calls=[];shift=10;match();assert(calls.some(x=>typeof x==='number'&&x<25));
raw.push(point(1,900,300));reload();match(); // potential offscreen duplicate: no certificate
rows.push(point(1,400,300)); // model actual duplicate entering, raw index still contains competing position at 900
// Use a raw feature reflecting the same fixed coordinates, move camera to expose it.
raw[raw.length-1]=point(1,400,300);reload();match();
raw=basic();rows=basic();reload();match();
source={};reload();rows.push(point(1,400,300));raw.push(point(1,400,300));match();
tile.tileID.wrap=1;reload();match();
projection='globe';match();
projection='mercator';pitch=40;match();pitch=0;
loaded=false;match();loaded=true;tile.state='errored';match();tile.state='loaded';visible=false;match();
console.log('12 controls: typed node/way; bounded reuse; old local witness wrong on duplicate; raw competing point; feature-index and source rebind; wrap; globe; pitch; pending/error; visibility');
