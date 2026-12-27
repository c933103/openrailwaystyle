import test from 'node:test';
import assert from 'node:assert/strict';
import {PolarLayer} from '../styles/polar-layer.mjs';
const box=[-1024,-1024,1024,1024];
const terrainIndex={relief:{size:2},units:{},carto:{tiles:[],n:1,from:10}};
const features={water:[],iceShelves:[],runways:[],places:[]};
const flush=async()=>{for(let i=0;i<60;i++)await Promise.resolve();};
function fixture({terrain=false,imagery=false,mode='carto',hold=false}={}) {
  const shots=[], requests=[], deleted=[], painted=[];
  const layer=new PolarLayer({data:new URL('https://fixture.invalid/'),units:()=> 'metric',
    palette:()=>mode, relief:()=>terrain,imagery:()=>imagery});
  const gl={disable(){},enable(){},blendFunc(){},deleteBuffer(){},deleteProgram(){},
    deleteTexture(x){deleted.push(x);}};
  const map={getProjection:()=>({type:'globe'}),getCenter:()=>({lat:0}),getZoom:()=>13,
    getContainer:()=>({clientWidth:640,clientHeight:400}),triggerRepaint(){painted.push(1);}};
  layer.onAdd(map,gl);
  Object.assign(layer,{fill(){},line(){},drawDepth(){},drawSatellite(){},upload:()=>({count:1}),
    drawRelief(cap,state){shots.push([cap,state.relief.id]);},
    json:async name=>{requests.push({name});return name.endsWith('index.json')?terrainIndex:features;},
    image:(name,{signal}={})=>{
      const item={name,signal};requests.push(item);const texture={id:requests.length};
      return hold?new Promise(resolve=>item.finish=()=>resolve(texture)):Promise.resolve(texture);
    }});
  return {layer,requests,deleted,shots,toggle:value=>terrain=value,setImagery:value=>imagery=value,
    async frame(view,transition=1){
      layer.preparedVisibility=view;
      layer.render(gl,{defaultProjectionData:{projectionTransition:transition}});
      assert.equal(layer.broken,undefined);
      await flush();
    },
    images:()=>requests.filter(x=>x.name.endsWith('relief.png'))};
}
for(const cap of ['north','south']) {
  test(cap+' keeps disabled relief out of a normal visit, fetches once on enable, and reuses it',async()=>{
    const f=fixture();await f.frame({[cap]:box});await f.frame({[cap]:box});
    assert.equal(f.images().length,0);
    assert.equal(f.requests.length,2);
    f.toggle(true);await f.frame({[cap]:box});await f.frame({[cap]:box});
    assert.equal(f.images().length,1);assert.equal(f.shots.at(-1)[0],cap);
    f.toggle(false);const old=f.shots.length;await f.frame({[cap]:box});assert.equal(f.shots.length,old);
    f.toggle(true);await f.frame({[cap]:box});assert.equal(f.images().length,1);assert.equal(f.shots.length,old+1);
  });
}
test('satellite relief is still used when the terrain overlay toggle is off',async()=>{
  const f=fixture({mode:'satellite',imagery:true});await f.frame({north:box});await f.frame({north:box});
  assert.equal(f.images().length,1);assert.equal(f.shots.at(-1)[0],'north');
});
test('an overlapping frame retains its request, leaving the cap cancels it, and late decode cannot win',async()=>{
  const f=fixture({terrain:true,hold:true});await f.frame({north:box});await f.frame({north:box});
  const initial=f.images()[0];assert.equal(f.images().length,1);
  assert.equal(initial.signal?.aborted,false);
  await f.frame({});assert.equal(initial.signal?.aborted,true);
  await f.frame({north:box});assert.equal(f.images().length,2);
  const next=f.images()[1];next.finish();await flush();await f.frame({north:box});
  const installed=f.layer.caps.north.relief;initial.finish();await flush();await f.frame({north:box});
  assert.equal(f.layer.caps.north.relief,installed);
  assert.equal(f.deleted.length,1);
  assert.equal(f.images().length,2);
});
test('rapid disable/re-enable aborts only the unused image and does not poison the retry budget',async()=>{
  const f=fixture({terrain:true,hold:true});await f.frame({south:box});const first=f.images()[0];
  f.toggle(false);await f.frame({south:box});assert.equal(first.signal?.aborted,true);
  f.toggle(true);await f.frame({south:box});assert.equal(f.images().length,2);
  f.images()[1].finish();await flush();await f.frame({south:box});
  assert.equal(f.layer.caps.south.assetWork.get('relief').attempts,0);
  assert.equal(f.requests.filter(x=>x.name.endsWith('.json')).length,2);
});
