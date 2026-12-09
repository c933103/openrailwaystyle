import assert from 'node:assert/strict';
import test from 'node:test';
import vtpbf from 'vt-pbf';
import {VectorTileFeature} from '@mapbox/vector-tile';
import {createFlatVectorLayerCache,flatVectorTile} from '../styles/flat-vector.mjs';
import {compileFlatFrame} from '../styles/flat-frame.mjs';

const feature=(points)=>[{paths:[Array.from({length:points})],properties:{}}];

test('over-budget scans retain a useful layer rather than replacing every decode',()=>{
  const c=createFlatVectorLayerCache(16), a=new Map(), b=new Map();
  let da=0,db=0;
  const loadA=()=>{++da;return feature(7);};
  const loadB=()=>{++db;return feature(7);};
  for(let i=0;i<5;i++){
    const frame=Symbol();
    const fixed=c.read(a,'rail',loadA,frame);
    const streaming=c.read(b,'rail',loadB,frame);
    assert.deepEqual(fixed,streaming);
  }
  assert.deepEqual([da,db],[1,5]);
  assert.equal(a.size,1);
  assert.equal(b.size,0);
});

test('owning draw, not incidental inspector calls, determines warm lifetime',()=>{
  const c=createFlatVectorLayerCache(16), a=new Map(), b=new Map(), inspector=new Map();
  const make=()=>feature(7);
  const seed=c.read(a,'rail',make,Symbol());
  c.read(inspector,'hover-layer',make);
  assert.equal(a.get('rail')?.features,seed);
  assert.equal(inspector.size,0);
  // Last frame's coverage can return immediately without replacing old bytes.
  c.read(b,'rail',make,Symbol());
  assert.equal(a.get('rail')?.features,seed);
  // Hovering at the old location is not a paint and does not prolong retention.
  assert.equal(c.read(a,'rail',make),seed);
  const now=c.read(b,'rail',make,Symbol());
  assert.equal(b.get('rail')?.features,now);
  assert.equal(a.size,0);
});

test('a miss that cannot fit does not partially evict cold entries',()=>{
  // Units are 3 + path length. Warm=11, cold=5, miss=12; evicting
  // the cold entry alone is not sufficient for the miss.
  const c=createFlatVectorLayerCache(18), warm=new Map(), cold=new Map(), miss=new Map();
  const keep=c.read(cold,'adjacent',()=>feature(2));
  const paint=Symbol();
  c.read(warm,'rail',()=>feature(8),paint);
  c.read(miss,'signal',()=>feature(9),paint);
  assert.equal(miss.size,0);
  assert.equal(cold.get('adjacent')?.features,keep);
  c.clear(warm);
  const loaded=c.read(miss,'signal',()=>feature(9),Symbol());
  assert.equal(miss.get('signal')?.features,loaded);
});

function payload(n,first){
  return vtpbf.fromGeojsonVt({rail:{features:Array.from({length:n},(_,i)=>({
    id:first+i,type:2,tags:{id:first+i},geometry:[[[0,30+i],[300,80+i]]],
  }))}},{version:2});
}

test('real Canvas frames keep rail strokes, shared draw reuse, and re-admit after source retirement',()=>{
  const c=createFlatVectorLayerCache(120);
  const tiles=[1,101,201].map((id,i)=>({tile:{z:4,x:i,y:7},vector:flatVectorTile(payload(12,id),c)}));
  const paint=compileFlatFrame([1,2].map(i=>({id:'rail-'+i,type:'line',source:'tracks','source-layer':'rail',paint:{'line-width':i}})));
  const camera={width:1024,height:720,zoom:5,tileTransform:tile=>[512,0,0,512,tile.x*256,0]};
  const native=VectorTileFeature.prototype.loadGeometry;
  let reads=0,strokes=0;
  VectorTileFeature.prototype.loadGeometry=function(...args){reads++;return native.apply(this,args);};
  const ctx={globalAlpha:1,save(){},restore(){},clearRect(){},beginPath(){},moveTo(){},lineTo(){},
    closePath(){},clip(){},setLineDash(){},stroke(){strokes++;}};
  const draw=(...active)=>{
    reads=strokes=0;
    const r=paint(ctx,camera,new Map([['tracks',active]]));
    assert.deepEqual([...r.layerDraws.values()],[12*active.length,12*active.length]);
    assert.equal(strokes,24*active.length);
    return reads;
  };
  try{
    assert.deepEqual([draw(...tiles.slice(0,2)),draw(...tiles.slice(0,2)),draw(...tiles.slice(0,2))],[24,12,12]);
    tiles[0].vector.release();
    assert.deepEqual([draw(...tiles.slice(1)),draw(...tiles.slice(1))],[24,12]);
    tiles[2].vector.release();
    assert.equal(draw(tiles[1]),0);
  }finally{VectorTileFeature.prototype.loadGeometry=native;}
});
