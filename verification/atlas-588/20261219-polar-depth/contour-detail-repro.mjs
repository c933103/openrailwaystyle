import assert from 'node:assert/strict';
import {PolarLayer} from '../../../styles/polar-layer.mjs';
import {CAP_RADIUS,encodeLine} from '../../../styles/polar.mjs';

for (const cap of ['north','south']) {
  const requests=[], seen=[], deleted=[];
  const exactBounds=[-CAP_RADIUS,-CAP_RADIUS,CAP_RADIUS,CAP_RADIUS];
  const zoom=13, view={[cap]:exactBounds};
  let palette='carto', forcedFailures=true;
  const contour=`${cap}-metric-0-0-0.json`, detail=`${cap}-carto-0-0.json`;
  const line=encodeLine([[-40,-40],[-10,10]]);
  globalThis.fetch=async (url,{signal}={})=>{
    const key=url.pathname.split('/').at(-1);
    assert.ok([contour,detail].includes(key),key);
    requests.push({key,signal});
    if(forcedFailures)return new Response('temporary',{status:503});
    return Response.json(key===contour?{lines:[[110,0,...line]]}:{roads:[line]});
  };
  const layer=new PolarLayer({data:new URL('https://fixture.invalid/'),units:()=> 'metric',
    palette:()=>palette,imagery:()=>palette==='satellite'});
  const gl={disable(){},enable(){},blendFunc(){},deleteBuffer(){},deleteProgram(){}};
  const map={triggerRepaint(){},getProjection:()=>({type:'globe'}),getCenter:()=>({lat:0}),getZoom:()=>zoom,
    getContainer:()=>({clientWidth:640,clientHeight:400}),project:()=>({x:100,y:100})};
  Object.assign(layer,{fill(){},drawRelief(){},line(mesh){if(mesh?.count)seen.push(mesh.count);},upload(v){
    return {count:v.indices?.length||0,bytes:(v.indices?.length||0)*4,buffers:[]};
  },freeMesh(tile){deleted.push(tile);},loadCap(name){const s=layer.caps[name];if(s.disc)return;
    Object.assign(s,{disc:{},reliefMesh:{},index:{units:{metric:[{from:0,n:1,tiles:['0-0']}]},carto:{from:10,n:1,tiles:['0-0']}}});
  }});
  layer.onAdd(map,gl);
  const opts={defaultProjectionData:{projectionTransition:1}};
  const frame=async (v=view)=>{layer.renderCaps(gl,opts,v);for(let i=0;i<64;i++)await Promise.resolve();};
  const count=key=>requests.filter(x=>x.key===key).length;
  await frame();
  assert.deepEqual([count(contour),count(detail)],[1,1]);
  assert.ok(layer.tiles.get(contour.slice(0,-5))?.failed);
  assert.ok(layer.tiles.get(detail.slice(0,-5))?.failed);

  forcedFailures=false;
  await frame();
  assert.deepEqual([count(contour),count(detail)],[1,1]);
  assert.deepEqual(seen,[]);
  await frame({});
  // An empty view invokes the renderer's actual detail release even though
  // coarse tiles remain in the retained budget.
  await frame();
  assert.deepEqual([count(contour),count(detail)],[1,2]);
  assert.equal(requests.filter(x=>x.key===detail)[0].signal.aborted,true);
  await frame();
  assert.ok(seen.length,'successfully rebuilt detail has drawn');
  assert.ok(layer.tiles.get(contour.slice(0,-5))?.failed);
  layer.onRemove();layer.onAdd(map,gl);
  await frame();await frame();
  assert.deepEqual([count(contour),count(detail)],[2,3]);
  assert.ok(!layer.tiles.get(contour.slice(0,-5))?.failed);
  console.log(JSON.stringify({cap,first:[1,1],stationary:[1,1],afterReturn:[1,2],afterLayerRecreation:[2,3],drawnMeshSizes:seen}));
  layer.onRemove();
}
