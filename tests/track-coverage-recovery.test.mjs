import test from 'node:test';
import assert from 'node:assert/strict';
import {createTrackCoverageRecovery} from '../styles/track-coverage-recovery.mjs';

const target={z:14,x:8192,y:8192}, outside={...target,x:8199}, healthy={...target,x:8193};
const url=({z,x,y})=>`atlastracks://${z}/${x}/${y}`;
const render=canonical=>({tileID:{canonical},state:'loaded'});
function fixture(){
 let now=0, owner={}, moving=false, online=true, timers=new Map(), seq=0;
 const refreshed=[],tiles=[render(target),render(outside),render(healthy)];
 const bounds={getWest:()=>-.001,getEast:()=>.05,getNorth:()=>.001,getSouth:()=>-.025};
 const manager={getSource:()=>owner,getRenderableIds:()=>[0,1,2],getIds:()=>tiles.map((_,i)=>i),getTileByID:i=>tiles[i]};
 const map={getSource:()=>owner,style:{tileManagers:{trackCounts:manager}},getBounds:()=>bounds,isMoving:()=>moving,
  refreshTiles:(id,coords)=>refreshed.push([id,coords])};
 const recovery=createTrackCoverageRecovery(()=>map,{now:()=>now,foreground:()=>online,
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
