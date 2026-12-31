import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const code=readFileSync(new URL('../styles/sw.js',import.meta.url),'utf8');
const timeout=ms=>new Promise(r=>setTimeout(()=>r(false),ms));
const before=async p=>Promise.race([p.then(()=>true),timeout(150)]);
function harness(scope, failure=false){
 const fonts=new Map(), handlers={}, saves=[], writes=[];
 let release, reached;
 const held=new Promise(r=>{release=r}), entered=new Promise(r=>{reached=r});
 const url=p=>new URL(p,scope).href, first=url('fonts/rare-han-v1/200.woff2'), second=url('fonts/world-v1/noto-sans-400-201.woff2'), index=url('fonts/rare-han-v1/index.json');
 const cache={match:async k=>fonts.get(k)?.clone(),put:async(k,r)=>{
   const body=await r.arrayBuffer();writes.push(k);
   if(k===first){reached();await held;if(failure)throw new DOMException('no quota','QuotaExceededError');}
   fonts.set(k,new Response(body,{headers:r.headers}));
 }};
 let online=true, fetches=0;
 const context=vm.createContext({URL,Response,Headers,Request,AbortController,DOMException,Date,ReadableStream,setTimeout,clearTimeout,location:{origin:new URL(scope).origin},caches:{open:async()=>cache},fetch:async r=>{if(!online)throw Error('offline');fetches++;return new Response(r.url===first?'first-font':r.url===second?'second-font':'index-json',{headers:{'content-type':'font/woff2','x-origin':'fixture'}})},self:{registration:{scope},addEventListener:(n,h)=>handlers[n]=h}});
 vm.runInContext(code,context);
 const request=url=>{let reply;handlers.fetch({request:{method:'GET',url,mode:'cors'},respondWith:p=>reply=p,waitUntil:p=>saves.push(p)});return reply};
 const read=async promise=>{const r=await promise;return [r.status,r.headers.get('x-origin'),await r.text()]};
 return {first,second,index,fonts,writes,request,read,entered,release,settle:async()=>Promise.all(saves),saves,offline:()=>online=false,fetches:()=>fetches};
}
for(const scope of ['https://atlas.test/','https://atlas.test/sub/']){
 for(const failure of [false,true]) test('network font response independent of pending optional Cache.put '+scope+' failure='+failure,async()=>{
  const h=harness(scope,failure), a=h.read(h.request(h.first));await h.entered;
  const b=h.read(h.request(h.second)), idx=h.read(h.request(h.index));
  const responsive=await Promise.all([before(a),before(b),before(idx)]);
  h.release();assert.deepEqual(await a,[200,'fixture','first-font']);assert.deepEqual(await b,[200,'fixture','second-font']);assert.deepEqual(await idx,[200,'fixture','index-json']);
  await h.settle();
  assert.deepEqual(responsive,[true,true,true],'visible font/index responses waited for optional storage');
  assert(h.saves.length>=3,'persistence must extend actual event lifetime');
  assert.equal(h.fonts.has(h.first),!failure);assert(h.fonts.has(h.second)&&h.fonts.has(h.index));
  const hits=h.fetches();h.offline();assert.deepEqual(await h.read(h.request(h.second)),[200,'fixture','second-font']);assert.equal(h.fetches(),hits);
  if(!failure)assert.deepEqual(await h.read(h.request(h.first)),[200,'fixture','first-font']);
 });
}
