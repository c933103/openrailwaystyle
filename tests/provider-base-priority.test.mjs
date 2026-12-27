import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {visibleRailTilePriority} from '../styles/rail-source-catalog.mjs';
const {installLabelProtocols}=await import(process.env.ATLAS_LABEL_SOURCE ? pathToFileURL(resolve(process.env.ATLAS_LABEL_SOURCE)) : new URL('../styles/tile-labels.mjs',import.meta.url));
const origin='https://openrailwaymap.app';
for(const [endpoint,z,x] of [
 ['railway_line_high',16,32770],
 ['railway_line_high,railway_text_km',16,32770],
 ['standard_railway_line_low',5,15],
 ['signals_railway_line_low',5,15],
 ['track_railway_line_low',5,15],
]){
 test(`the next shared slot takes visible ${endpoint} before older high-detail reads`,async()=>{
  const handlers={}, started=[], waits=new Map(), signals=[];
  const api=installLabelProtocols({addProtocol:(id,fn)=>handlers[id]=fn},{},(url,{signal})=>{
   started.push(url);
   return new Promise((resolve,reject)=>{
    const done=()=>resolve({ok:true,status:200,arrayBuffer:async()=>new ArrayBuffer(0)});
    waits.set(url,done);
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
   });
  },{tileRetries:[]});
  const send=(scheme,path)=>{
   const ctrl=new AbortController();signals.push(ctrl);
   return handlers[scheme]({url:`${scheme}://${origin}/${path}`,type:'arrayBuffer'},ctrl);
  };
  const tasks=[];
  try {
   for(let i=0;i<4;i++)tasks.push(send('atlasrail',`standard_railway_platforms/18/${131070+i}/131071`));
   assert.equal(started.length,4,'respect the same-origin admission cap');
   tasks.push(send('atlastext','railway_signals/18/131080/131071'));
   tasks.push(send('atlasrail',`${endpoint}/${z}/${x}/${x}`));
   assert.equal(started.length,4,'visible geometry does not evict an active reader');
   waits.get(started[0])();
   await tick();
   assert.equal(started.length,5);
   const layerOK=started[4].split('/')[3].split(',')[0]===endpoint.split(',')[0];
   assert.equal(layerOK,true,`first released slot was incorrectly used by ${started[4]}`);
   waits.get(started[4])();
   await tick();
   assert.match(started[5],/railway_signals/,'optional visible data still receives available work');
  } finally {
   for(const c of signals)c.abort();
   await Promise.allSettled(tasks);api.dispose();
  }
 });
}

test('priority is limited to known valid provider tiles and not derived or optional work',()=>{
 for (const value of [
  '/standard_railway_platforms/18/131073/131071',
  '/railway_signals/18/131073/131071',
  '/standard_station_entrances/18/131073/131071',
  '/railway_line_high/4/1/1',
  '/railway_line_high/16/65536/0',
  '/railway_line_high,other/16/1/1',
  '/unknown_railway_line_low/4/1/1',
  '/api/feature/railway_line_high/1',
 ]) assert.equal(visibleRailTilePriority(origin+value),0,value);
 assert.equal(visibleRailTilePriority('https://unrelated.example/railway_line_high/16/1/1'),0);
 assert.equal(visibleRailTilePriority(origin+'/railway_line_high/16/1/1?lang=ja'),-1);
});
