import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {createDeferredDem,deferredContourURL} from '../styles/viewport-settle.mjs';
import {contourOptions} from '../styles/map-model.mjs';
import {createSharedTileProtocols} from '../styles/shared-tile-protocols.mjs';
const vendor=await readFile(new URL('../node_modules/maplibre-contour/dist/index.min.js',import.meta.url),'utf8');
const realFixture=()=>{
 const ctx={URL,AbortController,Blob,ArrayBuffer,Uint8Array,Float32Array,performance,TextDecoder,TextEncoder,setTimeout,clearTimeout,console};ctx.self=ctx;ctx.window=ctx;
 vm.runInNewContext(vendor,ctx);
 const calls=[],messages=[];
 const actor={dest:{postMessage:data=>messages.push(data)},send(name,_,controller,timer,...args){
   calls.push({name,args,controller});
   if(name==='init')return Promise.resolve();
   if(name==='fetchTile')return Promise.resolve({data:new Blob([new Uint8Array([1,2,3])]),cacheControl:'public, max-age=12'});
   if(name==='fetchAndParseTile')return Promise.resolve({data:new Float32Array([2,3,4,5]),width:2,height:2});
   if(name==='fetchContourTile')return Promise.resolve({arrayBuffer:new Uint8Array([4,5,6]).buffer});
   throw new Error(name);
 }};
 const real=new ctx.mlcontour.DemSource({url:'https://fixture.invalid/{z}/{x}/{y}.png',encoding:'terrarium',maxzoom:15,id:'atlas',worker:true,actor});
 return {real,calls,messages};
};
test('all six production contour options return identical URL bytes to actual pinned distribution',()=>{
 const {real}=realFixture();
 for(const units of ['metric','imperial']) for(const kind of [undefined,'shelf','close']) {
   const options=contourOptions(units,kind);
   assert.equal(deferredContourURL(options),real.contourProtocolUrl(options));
 }
});
test('both protocol entries and Canvas readDem share real DemSource and original controller, URL and return values',async()=>{
 const {real,calls}=realFixture(),protocols=createSharedTileProtocols();
 let release,loads=0;
 const pending=new Promise(r=>release=r);
 const dem=createDeferredDem({protocols,load:()=>{loads++;return pending}});
 const a=new AbortController(),b=new AbortController(),c=new AbortController();
 const read=(url,controller)=>protocols.read({url,type:'arrayBuffer'},controller);
 const ras=read(dem.sharedDemProtocolUrl.replace('{z}','8').replace('{x}','12').replace('{y}','34'),a);
 const con=read(dem.contourProtocolUrl(contourOptions('imperial','shelf')).replace('{z}','9').replace('{x}','12').replace('{y}','34'),b);
 const heights=dem.getDemTile(7,12,34,c);
 await Promise.resolve();assert.equal(loads,1);release(real);
 const [ra,co,h]=await Promise.all([ras,con,heights]);
 assert.deepEqual([...new Uint8Array(ra.data)],[1,2,3]);assert.equal(ra.cacheControl,'public, max-age=12');
 assert.deepEqual([...new Uint8Array(co.data)],[4,5,6]);assert.deepEqual([...h.data],[2,3,4,5]);
 const fetched=calls.filter(c=>c.name!=='init');
 assert.deepEqual(fetched.map(f=>f.name),['fetchTile','fetchContourTile','fetchAndParseTile']);
 assert.deepEqual(fetched.map(f=>f.controller),[a,b,c]);assert.deepEqual(fetched.map(f=>f.args.slice(1,4)),[[8,12,34],[9,12,34],[7,12,34]]);
 assert.equal(fetched[1].args[4].multiplier,3.28084);
});
test('one cancelled request settles before shared library resolves and remaining callers still use it',async()=>{
 const {real,calls}=realFixture(),protocols=createSharedTileProtocols();let release,loads=0;
 const pending=new Promise(r=>release=r);
 const dem=createDeferredDem({protocols,load:()=>{loads++;return pending}});
 const a=new AbortController(),b=new AbortController();
 const cancelled=dem.getDemTile(8,12,34,a),active=dem.getDemTile(8,12,35,b);a.abort();
 await assert.rejects(cancelled,{name:'AbortError'});assert.equal(loads,1);
 release(real);await active;
 assert.equal(calls.filter(c=>c.name==='fetchAndParseTile').length,1);
});
test('failed script warm-up does not prevent next tile from retrying; no fallback bytes fabricated',async()=>{
 const {real}=realFixture(),protocols=createSharedTileProtocols();let loads=0,errors=0;
 const dem=createDeferredDem({protocols,load:async()=>{if(++loads===1)throw Error('fixture outage');return real},onError:()=>errors++});
 await dem.start();assert.equal(errors,1);assert.equal(loads,1);
 assert.equal((await dem.getDemTile(7,12,34)).width,2);assert.equal(loads,2);
});
test('late worker starts with current viewport and observes movement, removes listener when map removed',async()=>{
 const {real,messages}=realFixture(),protocols=createSharedTileProtocols();
 const events=new Map();let moving=true,release;
 const map={on(e,f){if(!events.has(e))events.set(e,new Set());events.get(e).add(f)},off(e,f){events.get(e)?.delete(f)},isMoving:()=>moving,isZooming:()=>false};
 const emit=e=>[...(events.get(e)||[])].forEach(f=>f());
 const dem=createDeferredDem({protocols,load:()=>new Promise(r=>release=r)});
 const ready=dem.start();dem.bindViewport(map);await Promise.resolve();
 assert.equal(messages.length,0);release(real);await ready;
 assert.equal(messages[0].moving,true);moving=false;emit('moveend');assert.equal(messages[1].moving,false);
 moving=true;emit('movestart');emit('remove');assert.equal(messages.at(-1).moving,false);
 const n=messages.length;emit('movestart');assert.equal(messages.length,n);
});
test('pending visible requests recover one shared transient library failure while stationary',async()=>{
 const {real,calls}=realFixture(),protocols=createSharedTileProtocols();
 let rejectFirst,loads=0,errors=0;
 const dem=createDeferredDem({protocols,load:()=>++loads===1?new Promise((_,reject)=>rejectFirst=reject):Promise.resolve(real),onError:()=>errors++});
 const warm=dem.start();
 const a=new AbortController(),b=new AbortController();
 const first=protocols.read({url:'atlas-shared://8/12/33',type:'arrayBuffer'},a);
 const second=dem.getDemTile(8,12,34,b);
 const c=new AbortController(),cancelled=dem.getDemTile(8,12,35,c);
 await Promise.resolve();c.abort();await assert.rejects(cancelled,{name:'AbortError'});rejectFirst(Error('fixture 503'));
 await warm;assert.equal(errors,1);
 assert.equal((await first).data.byteLength,3);assert.equal((await second).width,2);
 assert.equal(loads,2);assert.equal(calls.filter(x=>x.name==='fetchAndParseTile').length,1);
});
test('cancelled final subscriber does not retry failed optional warmup',async()=>{
 const {real}=realFixture(),protocols=createSharedTileProtocols();
 let fail,loads=0;
 const dem=createDeferredDem({protocols,load:()=>{loads++;return new Promise((_,reject)=>fail=reject)}});
 const warm=dem.start(),controller=new AbortController();
 const read=dem.getDemTile(8,1,2,controller);
 await Promise.resolve();controller.abort();await assert.rejects(read,{name:'AbortError'});
 fail(Error('fixture outage'));await warm;await Promise.resolve();assert.equal(loads,1);
});
test('permanent initialization outage has one retry per active demand only and rejects',async()=>{
 const protocols=createSharedTileProtocols();let loads=0;
 const dem=createDeferredDem({protocols,load:async()=>{loads++;throw Error('permanent fixture outage')}});
 const a=dem.getDemTile(8,1,2),b=dem.getDemTile(8,1,3);
 await assert.rejects(a,/permanent fixture outage/);await assert.rejects(b,/permanent fixture outage/);
 assert.equal(loads,2);
});
