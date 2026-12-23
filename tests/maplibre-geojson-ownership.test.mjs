import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createHash,webcrypto} from 'node:crypto';
import {MAPLIBRE_BACKPORT,MAPLIBRE_GEOJSON_OWNERSHIP_EDITS,backportMapLibre524} from '../styles/map-controls.mjs';
import {restoreOwnershipOnly} from './fixtures/maplibre-historical.mjs';
const bytes = await readFile(new URL('../node_modules/maplibre-gl/dist/maplibre-gl.js', import.meta.url));
const deployed = Buffer.from(await backportMapLibre524(bytes, webcrypto.subtle)).toString('utf8');
const hash=s=>createHash('sha256').update(s).digest('hex');
const ownershipOnly=restoreOwnershipOnly(deployed).toString('utf8');
let source=ownershipOnly;
for(const [before,after] of MAPLIBRE_GEOJSON_OWNERSHIP_EDITS){
 assert.equal(source.split(after).length,2);
 source=source.replace(after,()=>before);
}
assert.equal(hash(source),MAPLIBRE_BACKPORT.atlas11Sha256);
assert.equal(hash(deployed),MAPLIBRE_BACKPORT.sha256);
const [oldWorker,newWorker]=MAPLIBRE_GEOJSON_OWNERSHIP_EDITS[0];
const begin='loadTile(t){return e._(this,void 0,void 0,(function*(){const{uid:e}=t,i=new s(t);i.abort=new AbortController;';
const start=source.indexOf(begin);
assert.ok(start>0&&source.indexOf(begin,start+1)===-1);
const end=source.indexOf('abortTile(t){',start);
const methods=source.slice(start,end);
const patched=methods.replace(oldWorker,()=>newWorker);
assert.ok(ownershipOnly.includes(patched));
const reload=[...source.matchAll(/reloadTile\([te]\)\{[^{}]+this\._reloadLoadedTile\([te]\)[^{}]+\}/g)].find(m=>m[0].includes('this.loadTile('))?.[0];
assert.ok(reload);
const e={e:Object.assign,_:(self,_args,_promise,generator)=>new Promise((resolve,reject)=>{
 const g=generator.call(self);const step=(k,v)=>{try{const next=g[k](v);if(next.done)resolve(next.value);else Promise.resolve(next.value).then(v=>step('next',v),v=>step('throw',v));}catch(err){reject(err);}};step('next');})};
class s {
 parse(data){this.status='parsing';return new Promise((res,rej)=>this.pending.push({data,resolve:()=>{this.status='done';res({featureIndex:data});},reject:()=>rej(Error('controlled worker dependency rejection'))}));}
 constructor(p){this.pending=p.pending;}
}
function context(guard){
 const c=new (Function('e','s','return class {'+(guard?patched:methods)+reload+'}')(e,s))();
 const tileState=c.tileState={loaded:{},parsing:{},
  markLoaded(k,v){this.loaded[k]=v;},getLoaded(k){return this.loaded[k];},
  setParsing(k,v){this.parsing[k]=v;},consumeParsing(k){const v=this.parsing[k];delete this.parsing[k];return v;},
  clearParsing(k){delete this.parsing[k];},clearLoaded(){this.loaded={};}};
 const pending=[],params={uid:7,pending},advance=()=>{tileState.clearLoaded();c.epoch++;};
 c.epoch=1;c.loadVectorTile=()=>c.epoch<0?null:({vectorTile:c.epoch,rawData:Uint8Array.of(c.epoch).buffer});
 return {c,pending,params,advance,tileState};
}
async function run(guard,mode){
 const {c,pending:p,params,advance,tileState:s}=context(guard);
 const first=c.loadTile(params);
 const firstHandled=first.catch(e=>e.message);
 if(mode==='current-reject'){
  p[0].reject(); assert.match(await firstHandled,/dependency rejection/);assert.equal(s.getLoaded(7).vectorTile,1);
  return {retryOwner:s.getLoaded(7).vectorTile};
 }
 advance();
 if(mode==='empty-after-old-reject'){
  c.epoch=-1; assert.equal(await c.reloadTile(params),null);
  p[0].reject(); assert.match(await firstHandled,/dependency rejection/);
  c.epoch=2; const next=c.reloadTile(params);p[1].resolve();
  return {reloaded:(await next).featureIndex};
 }
 const second=c.reloadTile(params);
 if(mode==='old-reject-new-ready'){p[1].resolve();assert.equal((await second).featureIndex,2);}
 if(mode==='old-success-new-pending'){p[0].resolve();assert.equal((await first).featureIndex,1);}
 else {p[0].reject();assert.match(await firstHandled,/dependency rejection/);}
 const owner=s.getLoaded(7)?.vectorTile, activeParsing=s.parsing[7]?.rawData&&new Uint8Array(s.parsing[7].rawData)[0];
 const third=c.reloadTile(params);p[2].resolve();
 const thirdResult=await third;
 if(mode!=='old-reject-new-ready'){p[1].resolve();assert.equal((await second).featureIndex,2);}
 return {owner,activeParsing:activeParsing??null,reloaded:thirdResult.featureIndex,raw:thirdResult.rawTileData?new Uint8Array(thirdResult.rawTileData)[0]:null};
}
for(const mode of ['old-reject-new-pending','old-reject-new-ready','old-success-new-pending','empty-after-old-reject','current-reject']){
 test('packaged GeoJSON worker ownership: '+mode, async()=>{
  const old=await run(false,mode), fixed=await run(true,mode);
  if(mode==='current-reject'){
   assert.deepEqual(old,fixed);assert.equal(fixed.retryOwner,1);
   return;
  }
  assert.equal(fixed.reloaded,2);
  if(mode==='old-success-new-pending'){
   assert.equal(old.reloaded,2);
   assert.equal(old.activeParsing,null);
   assert.equal(fixed.activeParsing,2);
   assert.equal(fixed.raw,2);
  }else{
   assert.equal(old.reloaded,1,'exact atlas.11 negative control must fail');
  }
 });
}
test('a verified previous shell can transform atlas.11 bytes without the network',async()=>{
 assert.deepEqual(Buffer.from(await backportMapLibre524(Buffer.from(source),webcrypto.subtle)),Buffer.from(deployed));
 await assert.rejects(backportMapLibre524(Buffer.from(source+' '),webcrypto.subtle),/Unexpected MapLibre input/);
});
