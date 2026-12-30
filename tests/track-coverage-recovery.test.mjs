import test from 'node:test';
import assert from 'node:assert/strict';
import {createTrackCoverageRecovery} from '../styles/track-coverage-recovery.mjs';

const target={z:14,x:8192,y:8192}, outside={...target,x:8199}, healthy={...target,x:8193};
const url=({z,x,y})=>`atlastracks://${z}/${x}/${y}`;
const render=canonical=>({tileID:{canonical},state:'loaded'});
function fixture(source='trackCounts'){
 let now=0, owner={}, moving=false, online=true, timers=new Map(), seq=0;
 const refreshed=[],tiles=[render(target),render(outside),render(healthy)];
 const bounds={getWest:()=>-.001,getEast:()=>.05,getNorth:()=>.001,getSouth:()=>-.025};
 const manager={getSource:()=>owner,getRenderableIds:()=>[0,1,2],getIds:()=>tiles.map((_,i)=>i),getTileByID:i=>tiles[i]};
 const map={getSource:()=>owner,style:{tileManagers:{[source]:manager}},getBounds:()=>bounds,isMoving:()=>moving,
  refreshTiles:(id,coords)=>refreshed.push([id,coords])};
 const recovery=createTrackCoverageRecovery(()=>map,{railEvidence:source!=='trackCounts',now:()=>now,foreground:()=>online,
  setTimer(fn,ms){timers.set(++seq,[now+ms,fn]);return seq;},clearTimer(id){timers.delete(id);}});
 return {recovery,refreshed,tiles,timers,note:(coord,coverage)=>recovery.observe(owner,url(coord),coverage),
  setTime:value=>{now=value;},runTimers(value){now=value;for(const [id,[due,f]] of timers)if(due<=now){timers.delete(id);f();}},
  move:v=>{moving=v;},network:v=>{online=v;},replace:()=>{const old=owner;owner={};return old;}};
}

test('one active WebGL recheck after cooldown, not healthy, offscreen or busy tiles',()=>{
 const f=fixture(),r=f.recovery;
 f.note(target,'retryable-partial');f.note(outside,'retryable-partial');f.note(healthy,'complete');
 f.move(true);r.wake();assert.equal(f.timers.size,0);
 f.move(false);r.wake();assert.equal(f.timers.size,1);
 f.runTimers(4999);assert.deepEqual(f.refreshed,[]);
 // A non-renderable wrapped sibling still makes this canonical key busy.
 f.tiles.push({...render(target),state:'reloading'});
 f.runTimers(5000);assert.deepEqual(f.refreshed,[]);assert.equal(f.timers.size,0);
 f.tiles.pop();r.wake();assert.deepEqual(f.refreshed,[['trackCounts',[target]]]);
 f.note(target,'retryable-partial');f.setTime(25000);r.wake();assert.equal(f.refreshed.length,1);
 r.dispose();
});

test('source replacement, offline state and nonretryable coverage cannot trigger stale reloads',()=>{
 const f=fixture(),r=f.recovery;
 f.note(target,'retryable-partial');r.wake();assert.equal(f.timers.size,1);
 f.network(false);r.wake();assert.equal(f.timers.size,0);
 f.setTime(5000);r.wake();assert.equal(f.refreshed.length,0);
 const old=f.replace();
 r.observe(old,url(target),'retryable-partial');
 f.network(true);r.wake();assert.equal(f.refreshed.length,0);
 f.note(target,'partial');r.wake();assert.equal(f.timers.size,0);
 f.note(target,'retryable-partial');f.note(target,'complete');r.wake();assert.equal(f.timers.size,0);
 r.dispose();assert.equal(f.timers.size,0);
});

test('WebGL forwarding keeps unrelated handlers intact and respects abort and source replacement', async()=>{
 const f=fixture(),r=f.recovery,handlers=new Map(),ordinary=()=>null;
 const forward=r.forward((id,handler)=>handlers.set(id,handler));
 forward('atlasrail',ordinary);assert.equal(handlers.get('atlasrail'),ordinary);
 let deliver;
 forward('atlastracks',(req,controller)=>new Promise(ok=>{deliver=ok;}));
 const req={url:url(target)},a=new AbortController(),b=new AbortController(),c=new AbortController();
 const first=handlers.get('atlastracks')(req,a);
 a.abort();deliver({data:new ArrayBuffer(0),atlasCoverage:'retryable-partial'});
 await assert.rejects(first,{name:'AbortError'});f.setTime(10000);r.wake();assert.equal(f.refreshed.length,0);
 const second=handlers.get('atlastracks')(req,b);
 f.replace();deliver({data:new ArrayBuffer(0),atlasCoverage:'retryable-partial'});
 await second;f.setTime(20000);r.wake();assert.equal(f.refreshed.length,0);
 const third=handlers.get('atlastracks')(req,c);
 const tile={data:new ArrayBuffer(0),atlasCoverage:'retryable-partial'};
 deliver(tile);assert.equal(await third,tile);
 f.setTime(25000);r.wake();assert.deepEqual(f.refreshed,[['trackCounts',[target]]]);
 r.dispose();
});

test('WebGL waits for useful speed evidence before refreshing only the retained source and tile',async()=>{
 for(const [scheme,source] of [['atlasrail','railway'],['atlasowner','ownerRail'],['atlasaxle','axleRail']]){
  for(const outcome of ['replace','fail','obsolete','cancel','leave','busy','hidden']){
   const f=fixture(source),r=f.recovery,handlers=new Map();
   let done,checks=0;
   const recheck={delay:30000,ready:()=>{++checks;return new Promise(resolve=>{done=resolve;});}};
   const forward=r.forward((key,handler)=>handlers.set(key,handler));
   forward(scheme,async()=>({data:new ArrayBuffer(0),speedRecheck:recheck}));
   const read=async(path,controller=new AbortController())=>handlers.get(scheme)({
    url:scheme+'://https://tiles.example/'+path,
   },controller);
   await read('track_railway_line_low/14/8192/8192');
   await read('railway_line_high/14/16384/8192');
   await read('railway_line_high/14/8199/8192');
   r.wake();assert.equal(f.timers.size,0);
   const first=await read('railway_line_high/14/8192/8192');
   assert.equal(first.speedRecheck,undefined,'never send a callback to the worker');
   r.wake();f.runTimers(29999);assert.equal(checks,0);
   f.runTimers(30000);await Promise.resolve();
   assert.equal(checks,1);assert.equal(f.refreshed.length,0);
   if(outcome==='obsolete')f.replace();
   if(outcome==='cancel')r.dispose();
   if(outcome==='leave')f.tiles[0]=render(outside);
   if(outcome==='busy')f.tiles[0].state='reloading';
   if(outcome==='hidden')f.network(false);
   done(outcome!=='fail');await new Promise(resolve=>setImmediate(resolve));
   if(outcome==='busy'||outcome==='hidden'){
    assert.equal(f.refreshed.length,0);
    f.network(true);f.tiles[0].state='loaded';r.wake();
   }
   f.runTimers(90000);r.wake();
   assert.equal(checks,1);
   assert.deepEqual(f.refreshed,['replace','busy','hidden'].includes(outcome)?[[source,[target]]]:[]);
   r.dispose();
  }
 }
});
