import assert from 'node:assert/strict';
import test from 'node:test';
import {nextStationGrowth,stationGrowthIdentity,viewportStationGrowth,GROWTH_MAX} from '../styles/map-model.mjs';
import {createStationViewPaint,measureWebglStationGrowth} from '../styles/station-world.mjs';

const p=(id,x,y=100)=>({id,x,y}), W=400,H=250, g=(pts,opts)=>viewportStationGrowth(pts,W,H,opts);
test('one close pair constrains the whole viewport; sparse nearby views may grow at same zoom',()=>{
 const sparse=[p('node/1',40),p('node/2',150),p('node/3',320)];
 assert.equal(g(sparse),GROWTH_MAX);
 const dense=[p('node/4',300),p('node/5',305)];
 assert.equal(g(dense),1);
 assert.equal(g([...dense,...sparse]),1);
 const paint=createStationViewPaint(),zoom=15;
 for(const id of ['station-stations-dots','station-world-dots','station-curated-fallback-dots']){
  const w=x=>{const v=paint({id,type:'circle'},'infrastructure',zoom,x);return 2*(v['circle-radius']+v['circle-stroke-width']);};
  assert.equal(w(1),w(g([...dense,...sparse])));
  assert.ok(Math.abs(w(g(sparse))/w(1)-GROWTH_MAX)<1e-12);
 }
 const old=paint({id:'station-former-dots',type:'circle'},'infrastructure',zoom,1);
 assert.deepEqual(paint({id:'station-former-dots',type:'circle'},'infrastructure',zoom,GROWTH_MAX),old);
});
test('duplicates do not invent density, distinct typed identities do not collapse by name or number',()=>{
 const fixture={properties:{id:'node-42',name:'identical spelling'}};
 const curated={properties:{osm_type:'node',osm_id:'42',name:'identical spelling'}};
 const other={properties:{id:'relation-42',name:'identical spelling'}};
 assert.equal(stationGrowthIdentity(fixture,34,100),stationGrowthIdentity(curated,38,100));
 assert.notEqual(stationGrowthIdentity(fixture,34,100),stationGrowthIdentity(other,38,100));
 assert.equal(g([p(stationGrowthIdentity(fixture,34,100),34),p(stationGrowthIdentity(curated,38,100),38)]),GROWTH_MAX);
 assert.equal(g([p(stationGrowthIdentity(fixture,34,100),34),p(stationGrowthIdentity(other,38,100),38)]),1);
});
test('a close pair approaching from the viewport buffer changes the same factor continuously',()=>{
 const size=x=>g([p('node/1',200),p('node/3',x),p('node/4',x-6)]);
 const values=Array.from({length:57},(_,i)=>size(i-50));
 assert.equal(values[0],GROWTH_MAX);
 assert.equal(values.at(-1),1);
 assert.ok(values.slice(1).every((v,i)=>v<=values[i]&&values[i]-v<.035),values);
 assert.ok(size(-42)-size(-41)<.003,'the second point entering the halo must not jump');
});
test('growth waits for authoritative coverage and is conservative past budgets',()=>{
 assert.equal(g([p('node/1',200)],{complete:false}),1);
 assert.equal(g([]),1);
 assert.equal(g(Array.from({length:4100},(_,i)=>p('node/'+i,i))),1);
 assert.equal(g([p('node/1',200)]),GROWTH_MAX);
});
test('zoom/additional-detail scale is converted to CSS before density is sampled',()=>{
 const paint={id:'station-stations-dots',type:'circle',source:'stations',minzoom:12};
 for(const scale of [1,.5,.25]){
  const fixture=[
   {properties:{id:'node-1'},geometry:{type:'Point',coordinates:[30/scale,20/scale]}},
   {properties:{id:'node-2'},geometry:{type:'Point',coordinates:[46/scale,20/scale]}},
  ];
  const source={}; let tiles=[{state:'loaded'}];
  const manager={getSource:()=>source,getIds:()=>tiles.map((_,i)=>i),getTileByID:i=>tiles[i]};
  const map={
   style:{tileManagers:{stations:manager}},getSource:()=>source,
   getLayoutProperty:()=>'visible',isSourceLoaded:()=>true,
   getCanvas:()=>({clientWidth:W/scale,clientHeight:H/scale,getBoundingClientRect:()=>({width:W,height:H})}),
   project:([x,y])=>({x,y}),queryRenderedFeatures:()=>fixture,
  };
  assert.equal(measureWebglStationGrowth(map,[paint],14),g([p('node/1',30,20),p('node/2',46,20)]));
  for(const unavailable of [{state:'errored'},{state:'loading'},{state:'loaded',aborted:true},undefined]){
   tiles=[{state:'loaded'},unavailable];
   assert.equal(measureWebglStationGrowth(map,[paint],14),1);
  }
  // Retiring the failed tile changes the applicable selection, not the source.
  tiles=[{state:'loaded'}];
  assert.equal(measureWebglStationGrowth(map,[paint],14),g([p('node/1',30,20),p('node/2',46,20)]));
  manager.getSource=()=>({});
  assert.equal(measureWebglStationGrowth(map,[paint],14),1,'a replaced source is not coverage evidence');
  map.isSourceLoaded=()=>false;
  assert.equal(measureWebglStationGrowth(map,[paint],14),1);
 }
});
test('animate one scalar on presentation time, bounded and reversible',()=>{
 let x=1;
 const frames=Array.from({length:26},()=>x=nextStationGrowth(x,GROWTH_MAX,16));
 assert.equal(frames.at(-1),GROWTH_MAX);
 assert.ok(frames.every((v,i)=>v>=1&&v<=GROWTH_MAX&&(!i||v>=frames[i-1])));
 // The current density target is a ceiling, so a lower target must not be
 // exceeded even during reversal or after a suspended animation.
 const first=nextStationGrowth(GROWTH_MAX,1,10000);
 assert.equal(first,1);
 assert.equal(nextStationGrowth(first,1,-1),1);
 for(let i=0;i<26;i++)x=nextStationGrowth(x,1,16);
 assert.equal(x,1);
});
