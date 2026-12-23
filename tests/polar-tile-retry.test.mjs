import test from 'node:test';
import assert from 'node:assert/strict';
import {PolarLayer} from '../styles/polar-layer.mjs';
import {CAP_RADIUS as R,encodeLine} from '../styles/polar.mjs';

const left=[-R+100,-R+100,-R+200,-R+200], right=[R-200,-R+100,R-100,-R+200];
const both=[left[0],left[1],right[2],right[3]];
const line=encodeLine([[-40,-40],[-10,10]]);
const ok=key=>Response.json(key.includes('-carto-')?{roads:[line]}:{lines:[[-110,0,...line]]});
const bad=(n=503,headers={})=>new Response('bad',{status:n,headers});
const flush=async()=>{for(let i=0;i<48;i++)await Promise.resolve();};

function fixture(t,reply,{maxTiles=64}={}) {
  let now=0, id=0, paints=0, view, units='metric', palette='carto', zoom=13;
  const timers=new Map(), requests=[], draws=[];
  t.mock.method(performance,'now',()=>now);
  t.mock.method(globalThis,'setTimeout',(f,delay)=>{timers.set(++id,{f,at:now+delay});return id;});
  t.mock.method(globalThis,'clearTimeout',id=>timers.delete(id));
  t.mock.method(globalThis,'fetch',async (url,{signal})=>{
    const key=url.pathname.slice(1,-5);
    requests.push({key,signal,now});
    return reply(key,requests.filter(r=>r.key===key).length,signal);
  });
  const layer=new PolarLayer({data:new URL('https://fixture.invalid/'),units:()=>units,
    palette:()=>palette,imagery:()=>palette==='satellite',maxTiles});
  const gl={disable(){},enable(){},blendFunc(){},deleteBuffer(){},deleteProgram(){}};
  const map={getProjection:()=>({type:'globe'}),getCenter:()=>({lat:0}),getZoom:()=>zoom,
    getContainer:()=>({clientWidth:640,clientHeight:400}),triggerRepaint(){paints++;}};
  const indexBand={n:2,tiles:['0-0','1-0']};
  Object.assign(layer,{fill(){},line(mesh){if(mesh?.count)draws.push(mesh);},
    upload:(m)=>({count:m.indices.length,bytes:m.indices.length*4,buffers:[]}),
    loadCap(cap){
      Object.assign(this.caps[cap],{disc:{},index:{units:{metric:[indexBand],imperial:[indexBand]},carto:{from:10,...indexBand}}});
    }});
  layer.onAdd(map,gl);
  async function frame(next=view,changes={}) {
    view=next;units=changes.units??units;palette=changes.palette??palette;zoom=changes.zoom??zoom;
    layer.renderCaps(gl,{defaultProjectionData:{projectionTransition:1}},view);
    await flush();
  }
  async function advance(to) {
    let runs=0;
    for (;;) {
      const task=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
      if(!task||task[1].at>to)break;
      assert.ok(++runs<20,'no forever-due retry timer');
      timers.delete(task[0]);now=task[1].at;
      const n=paints;task[1].f();if(paints!==n)await frame();
    }
    now=to;
  }
  return {frame,advance,layer,requests,draws,timers,reads:key=>requests.filter(r=>r.key===key).map(r=>r.now)};
}
for(const cap of ['north','south'])test(`${cap}: visible contour and Carto recover independently without new input`,async t=>{
  const contour=`${cap}-metric-0-0-0`, carto=`${cap}-carto-0-0`;
  const f=fixture(t,(k,n)=>k===contour&&n===1?bad():k===carto&&n===1?bad(429,{'Retry-After':'2'}):ok(k));
  await f.frame({[cap]:both});
  await f.advance(1000);
  assert.deepEqual(f.reads(contour),[0,1000]);
  assert.deepEqual(f.reads(carto),[0]);
  await f.advance(2000);await f.frame();
  assert.deepEqual(f.reads(carto),[0,2000]);
  assert.deepEqual(f.reads(`${cap}-metric-0-1-0`),[0]);
  assert.deepEqual(f.reads(`${cap}-carto-1-0`),[0]);
  assert.ok(f.draws.length>=4);
  assert.equal(f.timers.size,0);
});
test('rapid pan cancels only unseen requests and screens old completion',async t=>{
  const held=new Map(), key='north-metric-0-0-0', overlapping='north-metric-0-1-0';
  const f=fixture(t,(k,n)=>k.includes('-metric-')&&n===1?new Promise(resolve=>held.set(k,resolve)):ok(k));
  await f.frame({north:both});await f.frame({north:right});
  assert.equal(f.requests.find(r=>r.key===key).signal.aborted,true);
  assert.equal(f.requests.find(r=>r.key===overlapping).signal.aborted,false);
  await f.frame({north:left});await f.frame({north:both});
  held.get(key)(Response.json({lines:[]}));held.get(overlapping)(Response.json({lines:[]}));
  await flush();await f.frame();
  assert.equal(f.layer.tiles.get(key).seabedMinor.count,6);
  assert.deepEqual(f.reads(key),[0,0]);
  assert.deepEqual(f.reads(overlapping),[0,0]);
  assert.deepEqual(f.reads('north-carto-1-0'),[0]);
});
test('unit, zoom and palette changes retire only the relevant retries and respect earlier deadline on return',async t=>{
  const key='north-metric-0-0-0', carto='north-carto-0-0';
  const f=fixture(t,(k,n)=>[key,carto].includes(k)&&n===1?bad():ok(k));
  await f.frame({north:left});await f.advance(100);
  await f.frame(undefined,{units:'imperial',zoom:9});await f.advance(150);
  assert.equal(f.timers.size,0);
  await f.frame(undefined,{units:'metric',palette:'satellite',zoom:13});
  await f.advance(1000);
  assert.deepEqual(f.reads(key),[0,1000]);
  assert.deepEqual(f.reads(carto),[0]);
  await f.frame(undefined,{palette:'carto'});await f.frame();
  assert.deepEqual(f.reads(carto),[0,1000]);
  assert.deepEqual(f.reads('north-imperial-0-0-0'),[100]);
});
test('body disconnect retries, while invalid or missing assets do not',async t=>{
  const contour='south-metric-0-0-0', carto='south-carto-0-0';
  const f=fixture(t,(k,n)=>{
    if(k===contour&&n===1)return {ok:true,json:async()=>{throw new TypeError('offline stream');}};
    if(k===carto)return new Response('{');
    if(k.includes('-1-0'))return bad(404);
    return ok(k);
  });
  await f.frame({south:both});await f.advance(10000);await f.frame({});
  await f.frame({south:both});await f.advance(20000);
  assert.deepEqual(f.reads(contour),[0,1000]);
  assert.deepEqual(f.reads(carto),[0]);
  assert.deepEqual(f.reads('south-metric-0-1-0'),[0]);
  assert.deepEqual(f.reads('south-carto-1-0'),[0]);
});
test('persistent errors exhaust per retained key and inactive records stay bounded',async t=>{
  const key='north-metric-0-0-0';
  const f=fixture(t,()=>bad(),{maxTiles:2});
  await f.frame({north:left});
  await f.advance(3000);await f.frame({});await f.advance(9000);
  await f.frame({north:left});await f.advance(18000);
  assert.deepEqual(f.reads(key),[0,1000,3000,9000]);
  assert.equal(f.timers.size,0);
  await f.frame({north:right});
  assert.equal(f.layer.tiles.size,2);
  assert.equal(f.layer.tiles.has(key),false);
});
