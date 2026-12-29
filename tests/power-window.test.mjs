import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {powerIndex,powerView,padView,coversView,decodePowerBytes} from '../styles/power-window.mjs';
import {createPowerFacilityLoader} from '../styles/power-facilities.mjs';

const point=(id,x,y)=>({type:'Feature',id,properties:{name:'Site '+id},geometry:{type:'Point',coordinates:[x,y]}});
const collection={type:'FeatureCollection',features:[
  point(4,0,0),point(1,20,0),
  {type:'Feature',id:12,geometry:{type:'LineString',coordinates:[[-10,0],[10,0]]},properties:{}},
  {type:'Feature',id:13,geometry:{type:'MultiPolygon',coordinates:[[[[-5,-5],[5,-5],[5,5],[-5,5],[-5,-5]]]]},properties:{}},
  point(40,-179.91,88),point(11,179.91,88),
  {type:'Feature',id:7,geometry:{type:'GeometryCollection',geometries:[
    {type:'MultiLineString',coordinates:[[[179,87],[-179,88]]]}
  ]},properties:{}}
]};
const ids=data=>data.features.map(f=>f.id);
const small=[-.5,-.5,.5,.5],east=[19.5,-.5,20.5,.5];
const bounds=([w,s,e,n])=>({getWest:()=>w,getSouth:()=>s,getEast:()=>e,getNorth:()=>n});
test('whole power geometries survive viewport selection in source order, including poles and repeated worlds',()=>{
  const select=powerIndex(collection);
  assert.deepEqual(ids(select(small)),[4,12,13]);
  assert.deepEqual(select(small).features[1].geometry.coordinates,[[-10,0],[10,0]]);
  assert.deepEqual(ids(select([1079,0,1081,1])),[4,12,13]);
  assert.deepEqual(ids(select([-540.25,87,-539.75,89])),[40,11,7]);
  assert.deepEqual(ids(select([179.8,87,180.2,89])),[40,11,7]);
  assert.deepEqual(ids(select([19.9,1,20.1,2])),[]);
  assert.deepEqual(ids(select(null)),ids(collection));
  assert.throws(()=>powerIndex({features:[]}),/Invalid/);
});
test('WebGL bounds, rotated Canvas corners, world copies and camera changes use the full visible area',()=>{
  const view=powerView({getBounds:()=>bounds([179,0,-179,5])});
  assert.deepEqual(view,[179,0,181,5]);
  const padded=padView(view);
  assert.ok(coversView(padded,[-181,0,-179,3]));
  assert.ok(!coversView(padded,[177,0,179,3]));
  const map={getCenter:()=>[180,2],platformProjection:{
    getContainer:()=>({clientWidth:400,clientHeight:200}),
    unproject:([x,y])=>({lng:(x? -179:179)+y/200,lat:x/100-y/200})
  }};
  assert.deepEqual(powerView(map),[179,-1,182,4]);
  assert.equal(powerView({getBounds:()=>{throw Error('moving');}}),null);
  assert.equal(powerView({}),null);
});

function setup({createWorker=()=>undefined,localize=data=>data,onError=assert.fail}={}) {
  const state={view:small,lang:'en',shown:[],requests:0};
  state.source={setData:data=>state.shown.push(data)};
  const map={getSource:()=>state.source,getBounds:()=>bounds(state.view)};
  state.refresh=createPowerFacilityLoader(map,{
    fetcher:async()=>{state.requests++;return new Response(gzipSync(JSON.stringify(collection)));},
    createWorker,language:()=>state.lang,localize,onError
  });
  return state;
}
test('small pans reuse a padded selection, other pans and languages use the same immutable snapshot',async()=>{
  const x=setup({localize:(data,lang)=>{
    data.features[0].properties.name+=' '+lang;
    return data;
  }});
  await x.refresh();
  assert.deepEqual(ids(x.shown[0]),[4,12,13]);
  x.view=[-.4,-.4,.6,.6];await x.refresh();
  assert.equal(x.shown.length,1);
  x.view=east;await x.refresh();
  assert.deepEqual(ids(x.shown[1]),[1]);
  x.lang='ja';await x.refresh();
  assert.equal(x.shown[2].features[0].properties.name,'Site 1 ja');
  x.source={setData:data=>x.shown.push(data)};
  await x.refresh();
  assert.equal(x.shown.length,4);
  assert.equal(x.requests,1);
  x.refresh.close();await x.refresh();
  assert.equal(x.shown.length,4);
});

function simulatedWorker() {
  let select;
  return {
    requests:[],closed:0,
    async postMessage({id,buffer,area}){
      if(buffer){
        select=powerIndex(await decodePowerBytes(buffer));
        this.onmessage({data:{id,ready:true}});
      } else this.requests.push(()=>this.onmessage({data:{id,data:structuredClone(select(area))}}));
    },
    terminate(){this.closed++;}
  };
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function waitForRequest(worker) {
  for(let i=0;!worker.requests.length&&i<200;i++)await new Promise(resolve=>setTimeout(resolve,2));
  assert.equal(worker.requests.length,1);
}
test('busy Power worker coalesces pans, discards stale results and closes on teardown',async()=>{
  const worker=simulatedWorker();
  const x=setup({createWorker:()=>worker});
  const first=x.refresh();
  await waitForRequest(worker);
  for(let i=0;i<30;i++){x.view=[i,0,i+1,1];await x.refresh();}
  x.view=east;
  assert.equal(worker.requests.length,1);
  worker.requests.shift()();
  await waitForRequest(worker);
  assert.equal(x.shown.length,0);
  worker.requests.shift()();
  await first;
  assert.deepEqual(ids(x.shown[0]),[1]);
  x.view=small;
  const last=x.refresh();
  await waitForRequest(worker);
  x.refresh.close();
  await last;
  worker.requests.shift()();await tick();
  assert.equal(worker.closed,1);
  assert.equal(x.shown.length,1);
});
test('worker construction and runtime errors use the retained bytes without a new fetch',async()=>{
  for(const createWorker of [
    ()=>{throw Error('blocked');},
    ()=>({postMessage(){this.onerror();},terminate(){}}),
  ]) {
    const x=setup({createWorker});
    await x.refresh();
    assert.deepEqual(ids(x.shown[0]),[4,12,13]);
    assert.equal(x.requests,1);
  }
  const worker=simulatedWorker(),x=setup({createWorker:()=>worker});
  const first=x.refresh();
  await waitForRequest(worker);
  worker.onmessageerror();
  await first;
  x.view=east;await x.refresh();
  assert.deepEqual(x.shown.map(ids),[[4,12,13],[1]]);
  assert.equal(x.requests,1);
});
