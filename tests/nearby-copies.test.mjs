import test from 'node:test';
import assert from 'node:assert/strict';
import {nearbyTransport,nearbyTransportResult} from '../styles/context.mjs';
import {flatSourcePoints} from '../styles/flat-source-points.mjs';

const point=(name,id,tile,coordinates=[0,0],properties={})=>({
  id,tile,sourceLayer:'poi',geometry:{type:'Point',coordinates},
  properties:{subclass:'bus_station',name,...properties}
});
const names=(rows,origin=[0,0])=>nearbyTransport(origin,rows,500,14).map(r=>r.feature.properties.name);
const west={z:14,x:8191,y:8192},east={z:14,x:8192,y:8192};

test('nearby resolves tile ownership before checking category, local zoom and duplicate rows',()=>{
  const copy=point('Wrong',0,west),owner=point('Right',0,east);
  for(const f of [owner,point('Closed',0,east,[0,0],{subclass:'hotel'}),
      point('Local',0,east,[0,0],{subclass:'bus_stop'})]){
    for(const rows of [[copy,f],[f,copy]])assert.deepEqual(names(rows),f===owner?['Right']:[]);
  }
  assert.deepEqual(names([copy,copy]),['Wrong']); // one available representation
  assert.deepEqual(names([copy,owner,copy]),['Right']);
  assert.deepEqual(names([]),[]);
});

test('separate layers, reused tile IDs and anonymous terminals do not swallow each other',()=>{
  const bus=point('One',3,east),far=point('Two',3,east,[.0008,0]);
  const air={...bus,sourceLayer:'aerodrome_label',properties:{name:'Flight'}};
  const a=point('A',undefined,east),b=point('B',undefined,east);
  const all=[bus,air,a,b,far,point('A',undefined,west),point('One',3,west)];
  const correct=names(all);
  assert.deepEqual(correct.slice().sort(),['A','B','Flight','One','Two']);
  assert.deepEqual(names(all.reverse()),correct);
  assert.deepEqual(names([bus,point('Other',4,east)]).sort(),['One','Other']);
});

test('the date line and an exact horizontal seam have one owner at either query order',()=>{
  const north={z:14,x:0,y:8191},south={z:14,x:0,y:8192};
  const a=point('Northern row',7,north,[180,0]),b=point('Southern row',7,south,[-180,0]);
  for(const rows of [[a,b],[b,a]])assert.deepEqual(names(rows,[180,0]),['Southern row']);
  const left=point('Buffer',7,{...north,x:16383,y:8192},[180,0]);
  for(const rows of [[left,b],[b,left]])assert.deepEqual(names(rows,[-180,0]),['Southern row']);
});

test('all four edges: nearby alone can read buffered points, and prefers owners when loaded',()=>{
  const z=14,n=2**z,extent=4096;
  for(const lat of [0,46,70])for(const [dx,dy] of [[0,-1],[0,1],[-1,0],[1,0]]){
    const x=9000,y=Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)*n/2);
    const make=(i,j,name)=>({tile:{z,x:x+i,y:y+j},vector:{layer:()=>[
      {id:53,type:1,extent,properties:{name,class:'aerialway',subclass:'station'},
       paths:[[{x:2048+2080*dx-i*extent,y:2048+2080*dy-j*extent}]]}
    ]}});
    const a=make(0,0,'Buffer'),b=make(dx,dy,'Owner');
    const origin=flatSourcePoints([b],['poi'])[0].geometry.coordinates;
    assert.deepEqual(flatSourcePoints([a],['poi']),[]);
    for(const [tiles,expected] of [[[a],'Buffer'],[[a,a],'Buffer'],[[a,b],'Owner'],[[b,a],'Owner'],[[b],'Owner']]){
      const f=flatSourcePoints(tiles,['poi'],{includeBuffer:true});
      assert.deepEqual(names(f,origin),[expected]);
    }
  }
});

test('an owning airport can be excluded; incomplete availability is not a persistent choice',()=>{
  const airport=(tile,type)=>({...point(type,33,tile),sourceLayer:'aerodrome_label',properties:{name:type,class:type}});
  const copy=airport(west,'international'),hidden=airport(east,'private');
  for(const [rows,expected] of [[[copy],['international']],[[copy,hidden],[]],[[hidden,copy],[]],[[],[]],[[copy],['international']]]){
    assert.deepEqual(names(rows),expected);
  }
});

test('conflicting buffers stay unresolved until an owner loads, even across permutations',()=>{
  const a=point('West',0,west), b=point('North',0,{...east,y:8191});
  const owner=point('Owner',0,east);
  for(const rows of [[a,b],[b,a],[a,b,a],[a,b,b]]){
    const {items,conflict}=nearbyTransportResult([0,0],rows,500,14);
    assert.equal(conflict,true);
    assert.deepEqual(items,[]);
    for(const order of [[...rows,owner],[owner,...rows],[rows[0],owner,...rows.slice(1)]]){
      assert.deepEqual(names(order),['Owner']);
      assert.equal(nearbyTransportResult([0,0],order).conflict,false);
    }
  }
  const same={...b,properties:{name:'West',subclass:'bus_station'}};
  assert.deepEqual(names([same,a]),['West']);
  const hotel=tile=>point('Hotel',1,tile,[0,0],{subclass:'hotel'});
  assert.equal(nearbyTransportResult([0,0],[hotel(west),{...hotel(east),properties:{subclass:'cafe'}}]).conflict,false);
  assert.equal(nearbyTransportResult([0,0],[hotel(west),point('Cafe',1,b.tile,[0,0],{subclass:'cafe'})]).conflict,false);
});

test('the eight-place cutoff does not depend on tile order',()=>{
  const rows=Array.from({length:12},(_,i)=>point('Terminal '+i,i+1,east));
  const a=names(rows);
  assert.equal(a.length,8);
  assert.deepEqual(names(rows.reverse()),a);
});
