import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {test} from 'node:test';
import {createCuratedStationPublisher} from '../styles/station-fallback.mjs';
const marker = (id, name = '') => ({id, type: 'Feature', properties: {name}, geometry: {type: 'Point', coordinates: [0, 0]}});
const v = (id, name) => [marker(id, name)];
const wake = () => new Promise(resolve => queueMicrotask(resolve));
class Source extends EventEmitter {
  constructor(initializing) {super();this.writes=[];this.busy=initializing;}
  loaded() { return !this.busy; }
  setData(data) { assert.equal(this.busy,false,'overlapped a real worker update');this.busy=true;this.writes.push(data.features.map(f=>[f.id,f.properties.name])); }
  event(which='content') {
    this.busy=false;
    if(which==='metadata'||which==='content') this.emit('data',{dataType:'source',sourceDataType:which});
    else this.emit(which==='abort'?'dataabort':'error',{dataType:'source',error:Error('fixture worker failure')});
  }
}
test('cold initial load and four keep-alive reversals submit one equivalent payload',async()=>{
 const s = new Source(true), publish=createCuratedStationPublisher(x=>x===s);
 publish(s,v(1));await wake();assert.deepEqual(s.writes,[]);
 s.event('metadata');await wake();assert.deepEqual(s.writes,[]);
 s.event();await wake();assert.deepEqual(s.writes,[[[1,'']]]);
 for(let i=0;i<4;i++){publish(s,v(1));await wake();}
 s.event();await wake();publish(s,v(1));await wake();assert.deepEqual(s.writes,[[[1,'']]]);
});
test('pending source keeps latest distinct station name and waits for content not metadata',async()=>{
 const s=new Source(false),publish=createCuratedStationPublisher(()=>true);
 publish(s,v(1));await wake();publish(s,v(1,'English'));await wake();publish(s,v(1,'Français'));await wake();
 assert.equal(s.writes.length,1);s.event('metadata');await wake();assert.equal(s.writes.length,1);
 s.event();await wake();assert.deepEqual(s.writes,[[[1,'']],[[1,'Français']]]);
});
for(const which of ['abort','error'])test(which+' retries identical payload only on new demand',async()=>{
 const s=new Source(false),publish=createCuratedStationPublisher(()=>true);
 publish(s,v(1));await wake();publish(s,v(1));await wake();s.event(which);await wake();await wake();assert.equal(s.writes.length,1);
 publish(s,v(1));await wake();assert.equal(s.writes.length,2);s.event();await wake();publish(s,v(1));await wake();assert.equal(s.writes.length,2);
});
test('deliberately returning to acknowledged data after a different in-flight request must publish again',async()=>{
 const s=new Source(false),publish=createCuratedStationPublisher(()=>true);publish(s,v(1));await wake();s.event();await wake();
 publish(s,v(2));await wake();publish(s,v(1));await wake();s.event();await wake();
 assert.deepEqual(s.writes,[[[1,'']],[[2,'']],[[1,'']]]);
});
test('an old replaced source cannot publish again or suppress the new source',async()=>{
 const old=new Source(false),fresh=new Source(false);let current=old;const publish=createCuratedStationPublisher(x=>x===current);
 publish(old,v(1));await wake();publish(old,v(2));await wake();
 current=fresh;publish(fresh,v(1));await wake();old.event('abort');await wake();assert.deepEqual(old.writes,[[[1,'']]]);assert.deepEqual(fresh.writes,[[[1,'']]]);
});
test('a tile error or early tile data is not a worker load receipt',async()=>{
 const s=new Source(false),publish=createCuratedStationPublisher(()=>true);publish(s,v(1));await wake();publish(s,v(2));await wake();
 s.emit('error',{tile:{},error:Error('unrelated tile')});s.emit('data',{dataType:'source',sourceDataType:'content',tile:{}});await wake();assert.equal(s.writes.length,1);
 s.event();await wake();assert.deepEqual(s.writes,[[[1,'']],[[2,'']]]);
});

test('the newest demand validator wins and a stale queued language never starts',async()=>{
 const s=new Source(false),publish=createCuratedStationPublisher(()=>true);
 let language='en';
 publish(s,v(1),()=>language==='en');await wake();
 publish(s,v(1,'Earlier language'),()=>language==='en');await wake();
 language='fr';s.event();await wake();assert.deepEqual(s.writes,[[[1,'']]]);
 let generation=1;
 publish(s,v(1,'Courant'),()=>generation===1);generation=2;
 publish(s,v(1,'Courant'),()=>generation===2);
 await wake();assert.deepEqual(s.writes,[[[1,'']],[[1,'Courant']]]);
});


test('equivalent newly allocated data and stable references do not re-publish',async()=>{
 const source=new Source(false),publish=createCuratedStationPublisher(()=>true);
 const features=v(1,'station');
 publish(source,features);await wake();source.event();await wake();
 publish(source,structuredClone(features));await wake();
 publish(source,features);await wake();
 assert.equal(source.writes.length,1);
});

test('actual app integration uses source acknowledgement only for WebGL and preserves Canvas ingress',async()=>{
 const {readFile}=await import('node:fs/promises');
 const {runInNewContext}=await import('node:vm');
 const src=await readFile(new URL('../styles/app.mjs',import.meta.url),'utf8');
 const start=src.indexOf('let populatedFlatMajorSource;');
 const end=src.indexOf('function updateMajorStations()',start);
 assert.ok(start>=0&&end>start,'application binding exists');
 const map={active:null,getSource:()=>map.active,getZoom:()=>4};
 const context={map,useFlat:false,ready:true,majorStationGeneration:1,
   settings:{language:'en',stations:true,background:'map'},createCuratedStationPublisher,
   shouldRefreshCuratedStationSource:()=>true,queueMicrotask,console};
 runInNewContext('let majorStationSearchData;\n'+src.slice(start,end)+'\nthis.publish=publishMajorStations;',context);
 const gl=new Source(false);map.active=gl;const features=v(1,'A');
 context.publish(gl,'en',features,1);await wake();assert.equal(gl.writes.length,1);
 gl.event('abort');await wake();context.publish(gl,'en',features,1);await wake();
 assert.equal(gl.writes.length,2,'actual app binding retries unchanged data after abandoned update');
 gl.event();await wake();context.publish(gl,'en',features,1);await wake();assert.equal(gl.writes.length,2);
 // No loaded/on/off contract is required from the Canvas source.
 let canvasWrites=0;const canvas={setData(){canvasWrites++;}};map.active=canvas;context.useFlat=true;
 context.publish(canvas,'en',features,1);context.publish(canvas,'en',features,1);
 assert.equal(canvasWrites,1);
});
