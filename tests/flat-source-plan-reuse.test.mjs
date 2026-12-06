import assert from 'node:assert/strict';
import {test} from 'node:test';
import {flatCamera} from '../styles/flat-camera.mjs';
import * as planner from '../styles/flat-source-plan.mjs';

const fixtures = [
  {type:'vector'}, {type:'vector',bounds:[170,-45,180,45]},
  {type:'vector',bounds:[-180,-45,-175,45]}, {type:'vector',active:false},
  {type:'raster',tileSize:256,maxzoom:6}, {type:'raster-dem',maxzoom:6},
  {type:'vector',minzoom:7,maxzoom:18},
];

test('sources share canonical visibility work but retain individual tile plans',()=>{
  // Match old behavior if createFlatFramePlanner does not exist on the base.
  const results=[];
  for(const args of [
    {center:[179.8,0],zoom:6.49,width:1920,height:1080,bearing:38},
    {center:[139.78,35.67],zoom:6.51,width:450,height:800,bearing:0},
    {center:[0,35],zoom:6,width:3000,height:1700,bearing:45},
  ]){
    for(const detail of [0,1,2]){
      const c=flatCamera(args),calls=[];
      const counted={...c,visibleTiles(z,limit){calls.push([z,limit]);return c.visibleTiles(z,limit);}};
      const memo=planner.createFlatFramePlanner?.(counted,100,detail)??(source=>planner.planFlatSourceTiles(counted,source,100,detail));
      const out=fixtures.map(source=>memo(source));
      assert.deepEqual(out,fixtures.map(source=>planner.planFlatSourceTiles(c,source,100,detail)),'source bounds/wraps/visibility and detail fallback stay identical');
      assert.ok(calls.length>0);
      results.push([calls.length,new Set(calls.map(JSON.stringify)).size]);
    }
  }
  assert.deepEqual(results.map(([total,unique])=>total-unique),Array(9).fill(0),'same-frame projections do not repeat');
});

test('the cache never crosses a camera snapshot or a different budget',()=>{
  const center=[179,0],a=flatCamera({center,zoom:5,width:1000,height:800,bearing:35});
  const b=a.panBy([500,-200]);
  const source={type:'raster'};
  const wrap=(c,limit,detail)=>planner.createFlatFramePlanner?.(c,limit,detail)??(source=>planner.planFlatSourceTiles(c,source,limit,detail));
  assert.notDeepEqual(wrap(a,100,0)(source),wrap(b,100,0)(source));
  assert.throws(()=>wrap(a,1,0)(source),/Flat map tile budget exceeded/);
  assert.deepEqual(wrap(a,100,1)(source),planner.planFlatSourceTiles(a,source,100,1));
});
