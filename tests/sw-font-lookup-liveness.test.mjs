import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const code=readFileSync(new URL('../styles/sw.js',import.meta.url),'utf8');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const deferred=()=>{let resolve;return {promise:new Promise(r=>resolve=r),resolve}};
function harness(scope,{holdOpen=false,holdKey=null,heldOrigin=false,offline=false,httpError=false}={}){
  const handlers={},rows=new Map(),saves=[],writes=[],matches=[],requests=[],pending=deferred(),origin=deferred();
  let held=true,opens=0,aborts=0;
  const url=p=>new URL(p,scope).href;
  const key=url('fonts/rare-han-v1/200.woff2'),other=url('fonts/rare-han-v1/201.woff2'),index=url('fonts/rare-han-v1/index.json');
  rows.set(key,new Response('cached-font'));rows.set(other,new Response('other-cached'));
  const cache={
    match:async k=>{matches.push(k);if(held&&holdKey===k)await pending.promise;return rows.get(k)?.clone()},
    put:async(k,r)=>{writes.push(k);rows.set(k,new Response(await r.arrayBuffer()))}
  };
  const ctx={URL,Request,Response,Headers,AbortController,AbortSignal,setTimeout,clearTimeout,ReadableStream,Date,
    location:{origin:new URL(scope).origin},caches:{open:async()=>{opens++;if(held&&holdOpen)await pending.promise;return cache}},
    self:{registration:{scope},addEventListener:(n,h)=>handlers[n]=h},fetch:async(r,opt)=>{
      requests.push(r.url);
      if(heldOrigin)await Promise.race([origin.promise,new Promise((_,reject)=>opt?.signal?.addEventListener('abort',()=>{aborts++;reject(new Error('aborted'))},{once:true}))]);
      if(offline)throw Error('offline');
      return new Response(r.url.endsWith('index.json')?'origin-index':'origin-font',{status:httpError?503:200});
    }};
  vm.runInNewContext(code,ctx);
  const request=k=>{let r;handlers.fetch({request:new Request(k),respondWith:p=>r=p,waitUntil:p=>saves.push(p)});return r.then(async response=>({status:response.status,body:await response.text()}),error=>({error:String(error)}));};
  return {key,other,index,url,rows,writes,matches,requests,request,opens:()=>opens,aborts:()=>aborts,release:()=>{held=false;pending.resolve()},releaseOrigin:origin.resolve,settle:()=>Promise.all(saves)};
}
for(const scope of ['https://atlas.test/','https://atlas.test/sub/']){
 test('hung optional open shares one native open and does not block online foreground '+scope,async()=>{
  const h=harness(scope,{holdOpen:true});const urls=[...Array.from({length:44},(_,i)=>h.url('fonts/rare-han-v1/'+(0x210+i).toString(16)+'.woff2')),h.index,h.url('fonts/world-v1/index.json')];
  let complete=false;const all=Promise.all(urls.map(h.request)).then(v=>{complete=true;return v});
  await sleep(700);const before=complete;const opens=h.opens();h.release();const replies=await all;await h.settle();await sleep(20);
  assert(before,'all visible font/index requests must finish before optional open releases');assert.equal(opens,1);
  assert(replies.every(x=>x.status===200));assert.equal(h.matches.length,0,'abandoned opens should not initiate late matches');
  // Next healthy miss persists; next healthy hit needs no origin.
  const k=urls[0];await h.request(k);await h.settle();assert(h.rows.has(k));const beforeHits=h.requests.length;await h.request(k);assert.equal(h.requests.length,beforeHits);
 });
 test('held match does not block origin or unrelated cached font '+scope,async()=>{
  const key=new URL('fonts/rare-han-v1/200.woff2',scope).href,h=harness(scope,{holdKey:key});let done=false;const held=h.request(key).then(x=>{done=true;return x});
  assert.deepEqual(await h.request(h.other),{status:200,body:'other-cached'});await sleep(650);const before=done;h.release();assert.deepEqual(await held,{status:200,body:'origin-font'});await h.settle();
  assert(before);assert(!h.writes.includes(key));assert.deepEqual(await h.request(key),{status:200,body:'cached-font'});assert.equal(h.requests.length,1);
 });
 test('healthy simultaneous cached-font burst bigger than admission cap stays offline '+scope,async()=>{
  const h=harness(scope,{offline:true});
  const keys=Array.from({length:66},(_,i)=>h.url('fonts/rare-han-v1/'+(0x300+i).toString(16)+'.woff2'));
  for(const k of keys)h.rows.set(k,new Response('offline-exact'));
  const replies=await Promise.all(keys.map(h.request));await h.settle();
  assert(replies.every(x=>x.status===200&&x.body==='offline-exact'));assert.equal(h.requests.length,0);
 });
 test('stalled match lane cannot accumulate unbounded calls or crowd out indexes '+scope,async()=>{
  const key=new URL('fonts/rare-han-v1/200.woff2',scope).href,h=harness(scope,{holdKey:key});
  h.rows.set(h.index,new Response('cached-index'));
  let complete=false;const all=Promise.all(Array.from({length:48},()=>h.request(key))).then(v=>{complete=true;return v});
  const idx=await h.request(h.index);await sleep(650);const before=complete,count=h.matches.filter(x=>x===key).length;
  h.release();const replies=await all;await h.settle();await sleep(20);
  assert(before);assert.equal(count,32);assert.deepEqual(idx,{status:200,body:'cached-index'});
  assert(replies.every(x=>x.status===200&&x.body==='origin-font'));
  assert(!h.writes.includes(key));const originCalls=h.requests.length;assert.deepEqual(await h.request(key),{status:200,body:'cached-font'});assert.equal(h.requests.length,originCalls);
 });
 for(const httpError of [false,true])test('late cached fallback survives '+(httpError?'HTTP failure':'offline rejection')+' '+scope,async()=>{
  const key=new URL('fonts/rare-han-v1/200.woff2',scope).href,h=harness(scope,{holdKey:key,httpError,offline:!httpError});
  const pending=h.request(key);await sleep(600);const originAttempted=h.requests.length;h.release();
  assert.deepEqual(await pending,{status:200,body:'cached-font'});assert.equal(originAttempted,1);await h.settle();
 });
 test('late valid cache beats a slow origin and aborts the losing fetch '+scope,async()=>{
  const key=new URL('fonts/rare-han-v1/200.woff2',scope).href,h=harness(scope,{holdKey:key,heldOrigin:true});
  const pending=h.request(key);await sleep(550);assert.equal(h.requests.length,1);h.release();assert.deepEqual(await pending,{status:200,body:'cached-font'});await sleep(50);h.releaseOrigin();assert.equal(h.aborts(),1);await h.settle();
 });
 test('unavailable cache and origin fails within bounded offline grace '+scope,async()=>{
  const key=new URL('fonts/rare-han-v1/200.woff2',scope).href,h=harness(scope,{holdKey:key,offline:true});
  let done=false;const t=Date.now(),pending=h.request(key).then(r=>{done=true;return r});await sleep(2450);const before=done;h.release();
  const r=await pending;assert(before,'failed origin must not wait indefinitely for native cache');assert.match(r.error,/offline/);assert(Date.now()-t<3300);await h.settle();
 });
}
