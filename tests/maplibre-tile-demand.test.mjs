import test from 'node:test';
import assert from 'node:assert/strict';
import {createMapLibreTileDemand} from '../styles/map-controls.mjs';

test('unstamped request comes through with its original controller',async()=>{
  const demand=createMapLibreTileDemand(), params={url:'atlasbase://fixture'}, controller=new AbortController();
  assert.equal(await demand.read(params,controller,(r,c)=>{
    assert.equal(r,params);assert.equal(c,controller);return 'result';
  }),'result');
});
test('missing/retired Atlas generation never enters the provider',async()=>{
  const demand=createMapLibreTileDemand(), controller=new AbortController(),tile={};
  const lease=demand.begin(tile);demand.retire(tile);
  await assert.rejects(demand.read(lease,controller,()=>assert.fail('retired provider entered')),{name:'AbortError'});
  await assert.rejects(demand.read({atlasTileDemand:10000},controller,()=>assert.fail('unknown provider entered')),{name:'AbortError'});
});
for(const fallback of [false,true])test('read cancellation remains separate within one generation'+(fallback?' without AbortSignal.any':''),async()=>{
  const desc=Object.getOwnPropertyDescriptor(AbortSignal,'any');
  if(fallback)Object.defineProperty(AbortSignal,'any',{value:undefined,configurable:true});
  try{
    const demand=createMapLibreTileDemand(), tile={}, lease=demand.begin(tile);
    const first=new AbortController(), second=new AbortController(), reasons=[];
    const wait=(p,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>{reasons.push(signal.reason.message);reject(signal.reason);},{once:true}));
    const a=demand.read(lease,first,wait);const b=demand.read(lease,second,wait);
    first.abort(new Error('worker stopped read 1'));
    await assert.rejects(a,/worker stopped read 1/);
    assert.deepEqual(reasons,['worker stopped read 1']);
    assert.equal(demand.current(tile,lease),true);
    demand.evict(tile);
    await assert.rejects(b,{name:'AbortError'});
    assert.deepEqual(reasons,['worker stopped read 1','Tile demand ended']);
    assert.equal(demand.current(tile,lease),false);
  }finally{if(fallback)Object.defineProperty(AbortSignal,'any',desc);}
});

test('each handoff reservation releases only with its own renderer invocation',()=>{
  const demand=createMapLibreTileDemand(),tile={};
  let active=0;
  const keep=()=>{active++;return ()=>active--;};
  const first=demand.enter(tile,keep,'atlasrail://fixture/16/1/2');
  const second=demand.enter(tile,keep,'atlasrail://fixture/16/1/2');
  assert.equal(active,1);
  assert.equal(demand.entryCurrent(tile,first),false);
  const reader=demand.begin(tile,second);
  const third=demand.enter(tile,keep,'atlasrail://fixture/16/1/2');
  assert.equal(active,2);
  demand.finish(tile,reader);
  assert.equal(demand.entryCurrent(tile,third),true,'older finish must not release the next generation');
  assert.equal(active,1);
  demand.retire(tile);
  assert.equal(active,0);
  assert.equal(demand.entryCurrent(tile,third),false);
  demand.release(tile,third);
  assert.equal(active,0);
});
