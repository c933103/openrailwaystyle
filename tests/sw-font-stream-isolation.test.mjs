import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const code=readFileSync(new URL('../styles/sw.js',import.meta.url),'utf8');
function harness(scope='https://atlas.test/maps/', quota=false) {
 const handlers={}, fonts=new Map(), shell=new Map(), writes=[], ready=[], dropped=[], persists=[];
 const url=p=>new URL(p,scope).href, slow=url('fonts/rare-han-v1/200.woff2'), fast=url('fonts/rare-han-v1/201.woff2'), index=url('fonts/rare-han-v1/index.json'), filler=url('fonts/rare-han-v1/210.woff2');
 fonts.set(index,new Response('index'));fonts.set(filler,new Response('fill'));
 let controller;const stream=new ReadableStream({start(c){controller=c;c.enqueue(new TextEncoder().encode('first'));}});
 const key=k=>typeof k==='string'?k:k.url;
 const cache=(rows,isShell=false)=>({match:async k=>rows.get(key(k))?.clone(),keys:async()=>[...rows.keys()].map(url=>new Request(url)),delete:async k=>{dropped.push(key(k));return rows.delete(key(k))},put:async(k,r)=>{
  const name=key(k);writes.push(name);
  if(isShell&&quota&&fonts.has(filler))throw new DOMException('no space','QuotaExceededError');
  const data=await r.arrayBuffer();rows.set(name,new Response(data,{headers:r.headers}));ready.push(name);
 }});
 const fontcache=cache(fonts), shellcache=cache(shell,true);
 const ctx=vm.createContext({URL,Response,Headers,Request,AbortController,DOMException,Date,ReadableStream,setTimeout,clearTimeout,location:{origin:new URL(scope).origin},caches:{open:async n=>n==='atlas-label-fonts-v1'?fontcache:shellcache},fetch:async r=>r.url===slow?new Response(stream):new Response('fast',{headers:{'content-type':'font/woff2'}}),self:{registration:{scope},addEventListener:(n,h)=>handlers[n]=h}});
 vm.runInContext(code+'\nthis.required=putRequiredShell;',ctx);
 const request=url=>{let reply;handlers.fetch({request:{method:'GET',url,mode:'cors'},respondWith:p=>reply=p,waitUntil:p=>persists.push(p)});return reply};
 return {slow,fast,index,filler,fonts,shell,writes,ready,dropped,request,settle:()=>Promise.all(persists),required:()=>ctx.required(shellcache,url('app.mjs?v=B'),new Response('B')),release:()=>{controller.enqueue(new TextEncoder().encode('last'));controller.close()},truncate:()=>controller.error(new Error('partial wire body'))};
}
const later=ms=>new Promise(r=>setTimeout(()=>r(false),ms));
const first=async p=>Promise.race([p.then(()=>true),later(120)]);
for(const scope of ['https://atlas.test/','https://atlas.test/maps/']){
 test('complete font does not queue behind other streaming font '+scope,async()=>{
  const h=harness(scope);const slow=h.request(h.slow);await later(15);const fast=h.request(h.fast);const independent=await first(fast);
  h.release();assert.equal(await(await slow).text(),'firstlast');assert.equal(await(await fast).text(),'fast');await h.settle();
  assert(independent);assert(h.ready.includes(h.fast)&&h.ready.includes(h.slow));assert(h.ready.indexOf(h.fast)<h.ready.indexOf(h.slow));assert.equal(await h.fonts.get(h.fast).text(),'fast');
 });
 test('truncated stream does not hold complete font or retain incomplete bytes '+scope,async()=>{
  const h=harness(scope);const slow=h.request(h.slow);await later(15);const fast=h.request(h.fast);const independent=await first(fast);
  h.truncate();await assert.rejects(async()=>{await(await slow).text()},/partial wire body/);assert.equal(await(await fast).text(),'fast');await h.settle();
  assert(independent);assert(!h.fonts.has(h.slow));assert(h.fonts.has(h.fast)&&h.fonts.has(h.index));
 });
 test('required quota reclamation does not wait on optional network body '+scope,async()=>{
  const h=harness(scope,true);const slow=h.request(h.slow);await later(15);const shell=h.required();const independent=await first(shell);
  h.release();await(await slow).text();await shell;await h.settle();
  assert(independent);assert(h.dropped.includes(h.filler));assert(h.fonts.has(h.index));assert(h.ready.some(x=>x.endsWith('app.mjs?v=B')));
 });
}
