import test from 'node:test';
import assert from 'node:assert/strict';
import * as recoveryModule from '../styles/rail-provider-recovery.mjs';
import {mapErrorMessage} from '../styles/status-ui.mjs';
const template='mainlinetiles://{z}/{x}/{y}';
const tile=(x=0,y=0,z=2,state='errored')=>({state,tileID:{canonical:{x,y,z}}});
function setup(){
 const sources={ref:{tiles:[template]},orm:{url:'atlasrail://https://openrailwaymap.app/example'},other:{tiles:['unlisted://{z}/{x}/{y}']},mixed:{tiles:[template,'https://other.example/{z}/{x}/{y}']}};
 const inventories={ref:[],orm:[],other:[],mixed:[]}, calls=[], timers=new Map();
 let visible=true, active=true, sequence=0, bounds={getWest:()=>-180,getEast:()=>180,getNorth:()=>85,getSouth:()=>-85};
 const map={getSource:id=>sources[id],getStyle:()=>({layers:Object.keys(sources).map(source=>({source,layout:{visibility:visible?'visible':'none'}}))}),
  getZoom:()=>2,getBounds:()=>bounds,refreshTiles:(id,coords)=>calls.push({id,coords}),style:{tileManagers:{}}};
 for(const id of Object.keys(sources)) map.style.tileManagers[id]={getSource:()=>sources[id],getIds:()=>inventories[id].map((_,i)=>i),getTileByID:i=>inventories[id][i]};
 const options={active:()=>active,setTimer:(fn,delay)=>{timers.set(++sequence,{fn,delay});return sequence;},clearTimer:id=>timers.delete(id)};
 // Fallback keeps the old exact module runnable as a negative control.
 const recovery=(recoveryModule.createRailRecovery??recoveryModule.createRailProviderRecovery)(map,{...options,firstPartyProtocols:['mainlinetiles']});
 const direct=(recoveryModule.createRailProviderRecovery)(map,{...options,provider:'https://openrailwaymap.app',tileProtocols:['mainlinetiles']});
 const fire=(id,t,error=new DOMException('decoder timed out','TimeoutError'))=>recovery.noteError({sourceId:id,tile:t,error});
 const tick=()=>{for(const [key,t] of [...timers]){if(timers.delete(key))t.fn();}};
 return {map,sources,inventories,calls,timers,recovery,direct,fire,tick,setVisible:v=>visible=v,setActive:v=>active=v,setBounds:v=>bounds=v};
}
test('visible first-party template timeout retries just active failed coordinates, not healthy siblings or ORM metadata',()=>{
 const f=setup(),bad=tile(),healthy=tile(1,0,2,'loaded');
 f.inventories.ref=[bad,healthy];assert.equal(f.fire('ref',bad),true);
 assert.equal(f.recovery.hasFailures(),false);assert.equal(f.recovery.hasFirstPartyFailures(),true);
 f.tick();assert.deepEqual(f.calls,[{id:'ref',coords:[{x:0,y:0,z:2}]}]);
 bad.state='loaded';f.recovery.noteSourceData({sourceId:'ref',tile:bad});assert.equal(f.recovery.hasFirstPartyFailures(),false);
 assert.equal(f.timers.size,0);f.recovery.dispose();
});
test('different template lists, replaced source and retired tiles cannot retain old retry authority',()=>{
 for(const changed of ['templates','source','retired']){
  const f=setup(),bad=tile();f.inventories.ref=[bad];assert.ok(f.fire('ref',bad));
  if(changed==='templates')f.sources.ref.tiles=['mainlinetiles://new/{z}/{x}/{y}'];
  if(changed==='source')f.sources.ref={tiles:[template]};
  if(changed==='retired')f.inventories.ref=[];
  f.recovery.wake();f.tick();assert.deepEqual(f.calls,[]);assert.equal(f.recovery.hasFirstPartyFailures(),false);f.recovery.dispose();
 }
});
test('first-party admission is explicit and never changes metadata, unrelated protocols or aborted requests',()=>{
 const f=setup();let t=tile();f.inventories.ref=[t];f.inventories.other=[t];f.inventories.mixed=[t];
 assert.equal(f.fire('other',t),false);assert.equal(f.fire('mixed',t),false);assert.equal(f.fire('ref',t,new DOMException('aborted','AbortError')),false);
 assert.equal(f.recovery.noteError({sourceId:'ref',error:new Error('Failed to fetch')}),false);assert.equal(f.timers.size,0);f.recovery.dispose();
});
test('same-coordinate loading copies, invisible and offline demand prevent retry without losing true active evidence',()=>{
 const f=setup(),bad=tile(),busy=tile(0,0,2,'loading');f.inventories.ref=[bad,busy];assert.ok(f.fire('ref',bad));
 f.tick();assert.equal(f.calls.length,0);busy.state='loaded';f.setActive(false);f.recovery.wake();assert.equal(f.timers.size,0);
 f.setActive(true);f.setVisible(false);f.recovery.wake();assert.equal(f.timers.size,0);
 f.setVisible(true);f.recovery.wake();f.tick();assert.equal(f.calls.length,1);f.recovery.dispose();
});
test('nonretryable integrity failure supersedes earlier decoder timeout for the exact direct-template tile',()=>{
 const f=setup(),bad=tile();f.inventories.ref=[bad];assert.ok(f.fire('ref',bad));
 assert.equal(f.fire('ref',bad,new Error('OSM reference tile digest mismatch')),false);assert.equal(f.timers.size,0);
 f.tick();assert.deepEqual(f.calls,[]);assert.equal(f.recovery.hasFirstPartyFailures(),false);f.recovery.dispose();
});
test('independent ORM and Atlas recovery report correctly without masquerading as one provider',()=>{
 const f=setup(),a=tile(),b=tile(1);f.inventories.ref=[a];f.inventories.orm=[b];assert.ok(f.fire('ref',a));
 let ctx={railRecovery:f.recovery,errors:new Map(),settings:{relief:false}};
 assert.match(mapErrorMessage(ctx),/^Atlas railway reference tiles unavailable/);assert.doesNotMatch(mapErrorMessage(ctx),/OpenRailwayMap/);
 assert.ok(f.fire('orm',b));assert.equal(f.timers.size,2);
 assert.match(mapErrorMessage(ctx),/OpenRailwayMap.*Atlas railway reference/);
 a.state='loaded';f.recovery.noteSourceData({sourceId:'ref',tile:a});assert.equal(f.recovery.hasFirstPartyFailures(),false);
 assert.equal(f.recovery.hasFailures(),true);assert.doesNotMatch(mapErrorMessage(ctx),/Atlas railway reference tiles unavailable/);
 f.tick();assert.deepEqual(f.calls.map(c=>c.id),['orm']);f.recovery.dispose();
});
test('all allowed template schemes use the same identity rule without needing a source name',()=>{
 const f=setup(),bad=tile();f.inventories.ref=[bad];
 assert.ok(f.direct.noteError({sourceId:'ref',tile:bad,error:new Error('Failed to fetch')}));
 f.tick();assert.equal(f.calls.length,1);f.direct.dispose();f.recovery.dispose();
});
test('first-party HTTP responses are not retried without provider pacing evidence; ORM semantics remain independent',()=>{
 const f=setup(),a=tile(),b=tile(1);f.inventories.ref=[a];f.inventories.orm=[b];
 for(const status of [408,429,503,520])assert.equal(f.fire('ref',a,{status}),false);
 assert.equal(f.timers.size,0);assert.equal(f.fire('orm',b,{status:503}),true);f.tick();
 assert.deepEqual(f.calls.map(c=>c.id),['orm']);f.recovery.dispose();
});
test('first-party direct-template retry waits for a current renderer inventory rather than inventing demand',()=>{
 const f=setup(),a=tile();f.inventories.ref=[a];assert.ok(f.fire('ref',a));
 const mgr=f.map.style.tileManagers.ref;delete f.map.style.tileManagers.ref;
 f.tick();assert.equal(f.calls.length,0);
 f.map.style.tileManagers.ref=mgr;f.recovery.wake();f.tick();assert.deepEqual(f.calls,[{id:'ref',coords:[{x:0,y:0,z:2}]}]);f.recovery.dispose();
});
test('offscreen pending retry retires, but return of the same failed active copy restarts only that coordinate',()=>{
 const f=setup(),bad=tile(0,1,2);f.inventories.ref=[bad];assert.ok(f.fire('ref',bad));
 f.setBounds({getWest:()=>90,getEast:()=>140,getNorth:()=>85,getSouth:()=>-85});
 f.recovery.wake();f.tick();assert.equal(f.calls.length,0);
 f.setBounds({getWest:()=>-180,getEast:()=>-90,getNorth:()=>85,getSouth:()=>-85});f.recovery.wake();f.tick();
 assert.deepEqual(f.calls,[{id:'ref',coords:[{x:0,y:1,z:2}]}]);f.recovery.dispose();
});
test('orthogonal terrain and bathymetry warnings survive simultaneous Atlas reference recovery',()=>{
 const f=setup(),t=tile();f.inventories.ref=[t];assert.ok(f.fire('ref',t));
 for (const id of ['terrain3d','bathymetry']){
  const ctx={railRecovery:f.recovery,errors:new Map([[id,{}],['railReference',{}]]),settings:{relief:true},terrain3DSelected:true};
  const msg=mapErrorMessage(ctx);assert.match(msg,id==='terrain3d'?/3D elevation tiles/:/Bathymetry tiles/);assert.match(msg,/Atlas railway reference tiles unavailable/);
 }
 f.recovery.dispose();
});

test('ownership warning retains grey-line qualification and independent retry information',()=>{
 const ctx={railRecovery:{hasFailures:()=>true,hasFirstPartyFailures:()=>true,failedSourceIds:()=>['railReference','railway'],firstPartyFailedSourceIds:()=>['railReference']},errors:new Map(),settings:{mode:'owner',relief:false}};
 const message=mapErrorMessage(ctx);
 assert.match(message,/Atlas ownership data unavailable/);
 assert.match(message,/OpenRailwayMap data is also incomplete/);
 assert.match(message,/A grey line here cannot confirm that ownership is missing/);
 assert.match(message,/Atlas railway reference tiles unavailable\. Retrying failed tiles\./);
});

