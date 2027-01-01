import test from 'node:test';
import assert from 'node:assert/strict';
import {nextStationGrowth as advance, GROWTH_MAX} from '../styles/map-model.mjs';

test('a stable density ceiling advances on elapsed time, not callback count',()=>{
  for(const ceiling of [1.25,1.63,GROWTH_MAX])for(const start of [1,1.1]){
    for(const elapsed of [64,100,128,180,240,320]){
      const one=advance(start,ceiling,elapsed,ceiling);
      let many=start;
      for(let i=0;i<8;i++)many=advance(many,ceiling,elapsed/8,ceiling);
      assert.ok(Math.abs(one-many)<1e-12, JSON.stringify({start,ceiling,elapsed,one,many}));
    }
  }
});

test('a delayed frame settles a completed transition without requesting a residual step',()=>{
  for(const ceiling of [1.05,1.32,GROWTH_MAX]){
    assert.equal(advance(1,ceiling,320,ceiling),ceiling);
    assert.equal(advance(1,ceiling,10000,ceiling),ceiling);
    const small=advance(1,ceiling,16,ceiling);
    assert.ok(small>1 && small<ceiling);
  }
});

test('do not use time spent at another ceiling to inflate a newly available marker',()=>{
  for(const old of [undefined,1,1.15,GROWTH_MAX]){
    const first=advance(1.1,1.6,10000,old);
    assert.equal(first,advance(1.1,1.6,50,old));
    assert.ok(first>1.1 && first<1.6);
    assert.equal(advance(first,1,0,1.6),1);
    assert.equal(advance(first,1.1,500,1.6),1.1);
  }
});

test('invalid elapsed time cannot poison the shared scalar or exceed a tighter ceiling',()=>{
  for(const elapsed of [0,-50,NaN,Infinity,-Infinity]){
    assert.equal(advance(1.2,1.7,elapsed,1.7),1.2);
    assert.equal(advance(1.7,1.2,elapsed,1.7),1.2);
  }
});
