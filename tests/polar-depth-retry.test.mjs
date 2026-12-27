import test from 'node:test';
import assert from 'node:assert/strict';
import {PolarLayer} from '../styles/polar-layer.mjs';

const bounds = [-1,-1,1,1];
const relief = {size:2,x0:-550,step:550};
const metadata = () => ({format:'rg8-metres-water-mask-v1',...relief,maxDepth:11500});
const png = () => new Response(new Uint8Array([1]), {headers:{'Content-Type':'image/png'}});
const flush = async () => { for (let i=0;i<48;i++) await Promise.resolve(); };

async function harness(t,{reply=()=>png(),decode,configure=()=>{},draw}={}) {
  let now=0, handle=0, paints=0, currentView=null, imagery=true, transition=1, palette='carto';
  const jobs=new Map(), calls=[], deleted=[], draws=[], active=new Map();
  t.mock.method(performance,'now',()=>now);
  t.mock.method(globalThis,'setTimeout',(fn,delay)=>{jobs.set(++handle,{fn,at:now+delay});return handle;});
  t.mock.method(globalThis,'clearTimeout',key=>jobs.delete(key));
  t.mock.method(globalThis,'fetch',async (url,{signal})=>{
    const cap=url.pathname.match(/\/(north|south)-depth\.png$/)?.[1];
    assert.ok(cap,'no unrelated requests');
    calls.push({cap,now,signal});
    active.set(cap,(active.get(cap)??0)+1);
    return reply(cap,active.get(cap),signal);
  });
  const saved=Object.getOwnPropertyDescriptor(globalThis,'createImageBitmap');
  Object.defineProperty(globalThis,'createImageBitmap',{configurable:true,writable:true,
    value:decode??(async()=>({width:2,height:2,close(){}}))});
  t.after(()=>saved?Object.defineProperty(globalThis,'createImageBitmap',saved):delete globalThis.createImageBitmap);
  const layer=new PolarLayer({data:new URL('https://fixture.invalid/'), units:()=> 'metric',
    imagery:()=>imagery, palette:()=>palette, relief:()=>false});
  let textures=0;
  const gl={disable(){},enable(){},blendFunc(){},createTexture:()=>++textures,bindTexture(){},texImage2D(){},
    texParameteri(){},deleteTexture:tex=>deleted.push(tex),deleteBuffer(){},deleteProgram(){}};
  const map={triggerRepaint(){paints++;},getProjection:()=>({type:'globe'}),getCenter:()=>({lat:0}),getZoom:()=>3,
    getLayer:id=>id==='terrain-bathymetry'?{id}:null,getContainer:()=>({clientWidth:640,clientHeight:400})};
  const fill=()=>{};
  Object.assign(layer,{fill,drawRelief:fill,line:fill,
    loadCap(cap){
      const state=this.caps[cap];
      if(state.disc)return;
      Object.assign(state,{disc:{},reliefMesh:{},index:{depth:metadata(),relief},relief:'stable-relief'});
      configure(cap,state);
    },
    drawDepth(state,_shader,_projection,_fade,imagery){const cap=Object.keys(this.caps).find(key=>this.caps[key]===state); draws.push([cap,state.depth,Boolean(imagery)]);draw?.(cap); }});
  layer.onAdd(map,gl);
  const frame=async (view=currentView,options={})=>{
    currentView=view;
    imagery=options.imagery??imagery; palette=options.palette??palette; transition=options.transition??transition;
    layer.renderCaps(gl,{defaultProjectionData:{projectionTransition:transition}},view);
    await flush();
  };
  const advance=async (target)=>{
    assert.ok(target>=now);
    let steps=0;
    for(;;) {
      const next=[...jobs].sort((a,b)=>a[1].at-b[1].at)[0];
      if(!next||next[1].at>target)break;
      assert.ok(++steps<25,'timer must not spin without new demand');
      jobs.delete(next[0]);now=next[1].at;
      const prior=paints;next[1].fn();if(paints!==prior)await frame();
      await flush();
    }
    now=target;
  };
  return {layer,gl,map,calls,draws,jobs,deleted,frame,advance,
    paintCount:()=>paints,attempts:cap=>calls.filter(x=>x.cap===cap).map(x=>x.now)};
}

for(const cap of ['north','south'])test(`${cap} 503 recovers on a stationary globe, alongside healthy other cap`,async t=>{
  let bitmaps=0;
  const r=await harness(t,{reply:(which,n)=>which===cap&&n===1?new Response('',{status:503}):png(),
    decode:async()=>{bitmaps++;return {width:2,height:2,close(){}};}});
  await r.frame({north:bounds,south:bounds});
  const other=cap==='north'?'south':'north', before=r.layer.caps[cap].disc;
  assert.equal(r.layer.caps[cap].depth,undefined);
  assert.equal(r.layer.caps[other].depth,1);
  assert.equal(r.layer.caps[cap].relief,'stable-relief');
  const pending=[...r.jobs.keys()];
  assert.equal(pending.length,1);
  await r.frame();
  assert.deepEqual([...r.jobs.keys()],pending);
  await r.advance(999); assert.deepEqual(r.attempts(cap),[0]);
  await r.advance(1000); assert.deepEqual(r.attempts(cap),[0,1000]);
  assert.equal(r.layer.caps[cap].depth,2);
  assert.equal(r.layer.caps[cap].disc,before);
  assert.deepEqual(r.attempts(other),[0]);
  await r.frame();
  assert.ok(r.draws.some(([which,id])=>which===cap&&id===2));
  assert.equal(bitmaps,2);
  assert.equal(r.jobs.size,0);
});

for(const mode of ['no imagery','offscreen','flat transition'])test(`depth retry is not admitted with ${mode}`,async t=>{
  const r=await harness(t,{reply:(_cap,n)=>n===1?new Response('',{status:503}):png()});
  const north={north:bounds,south:null};
  await r.frame(north); await r.advance(200);
  if(mode==='no imagery')await r.frame(north,{imagery:false});
  if(mode==='offscreen')await r.frame({north:null,south:null});
  if(mode==='flat transition')await r.frame(north,{transition:0});
  assert.equal(r.jobs.size,0);
  const paints=r.paintCount();await r.advance(5000);
  assert.equal(r.paintCount(),paints);assert.deepEqual(r.attempts('north'),[0]);
  await r.frame(north,{imagery:true,transition:1});
  assert.deepEqual(r.attempts('north'),[0,5000]);assert.equal(r.layer.caps.north.depth,1);
});

test('Retry-After is respected and bounds repeated depth requests',async t=>{
  const r=await harness(t,{reply:()=>new Response('',{status:429,headers:{'Retry-After':'3'}})});
  await r.frame({north:bounds});await r.advance(2999);
  assert.deepEqual(r.attempts('north'),[0]);
  await r.advance(30000);await r.frame();
  assert.deepEqual(r.attempts('north'),[0,3000,6000,10000]);assert.equal(r.jobs.size,0);
});
test('a dropped depth body retries through fetch classification, not bitmap decode',async t=>{
  let decode=0;
  const r=await harness(t,{reply:(_cap,n)=>n!==1?png():new Response(new ReadableStream({
    pull(controller){controller.error(new TypeError('body transport interrupted'));}
  })),decode:async()=>{decode++;return {width:2,height:2,close(){}};}});
  await r.frame({south:bounds});assert.equal(decode,0);
  await r.advance(1000);assert.equal(decode,1);
  assert.deepEqual(r.attempts('south'),[0,1000]);assert.equal(r.layer.caps.south.depth,1);
});
for(const [label,options,n] of [
  ['404',{reply:()=>new Response('',{status:404})},1],
  ['invalid index',{configure:(_cap,s)=>{s.index.depth.step=12;}},0],
  ['wrong dimensions',{decode:async()=>({width:3,height:2,close(){}})},1],
  ['invalid image',{decode:async()=>{throw new TypeError('invalid png');}},1],
  ['shader failure',{draw:()=>{throw new Error('bad shader');}},1]
])test(`${label} remains a fallback and does not retry a fixed asset`,async t=>{
  const r=await harness(t,options);
  await r.frame({north:bounds}); await r.frame(); await r.advance(40000); await r.frame();
  assert.equal(r.attempts('north').length,n);
  assert.equal(r.layer.caps.north.depthFailed,true);assert.equal(r.jobs.size,0);
});
test('removal cancels its deadline and a late old-generation rejection cannot poison the new cap',async t=>{
  let reject;
  const r=await harness(t,{reply:(_cap,n)=>n===1?new Response('',{status:503}):n===2
    ?new Promise((_,fail)=>{reject=fail;}):png()});
  await r.frame({south:bounds});assert.equal(r.jobs.size,1);
  r.layer.onRemove();assert.equal(r.jobs.size,0);await r.advance(2000);
  r.layer.onAdd(r.map,r.gl);await r.frame();
  r.layer.onRemove();assert.equal(r.calls[1].signal.aborted,true);
  r.layer.onAdd(r.map,r.gl);await r.frame();
  reject(new TypeError('belongs to old generation'));await flush();
  assert.equal(r.layer.caps.south.depth,1);
  assert.equal(r.layer.caps.south.depthFailed,undefined);
  assert.equal(r.jobs.size,0);
  assert.deepEqual(r.attempts('south'),[0,2000,2000]);
});

test('Map depth remains demanded when satellite imagery is off', async t=>{
  const r=await harness(t,{reply:(_cap,n)=>n===1?new Response('',{status:503}):png()});
  await r.frame({north:bounds},{imagery:false,palette:'map'});
  await r.advance(1000);await r.frame();
  assert.deepEqual(r.attempts('north'),[0,1000]);
  assert.deepEqual(r.draws.at(-1),['north',1,false]);
  assert.equal(r.jobs.size,0);
});
