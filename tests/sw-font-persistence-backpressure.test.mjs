import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const code=readFileSync(new URL('../styles/sw.js',import.meta.url),'utf8');
const MiB=1024*1024;
function harness(scope, {fail=false, size=65536, misleading=false}={}){
  const rows=new Map(), handlers={}, saves=[], writes=[], admissions=[];
  let release,reached,held=true,fetches=0;
  const blocked=new Promise(r=>release=()=>{held=false;r()}), entered=new Promise(r=>reached=r);
  const url=x=>new URL(x,scope).href, slow=url('fonts/rare-han-v1/200.woff2'), index=url('fonts/rare-han-v1/index.json'), worldIndex=url('fonts/world-v1/index.json');
  const cache={match:async k=>rows.get(k)?.clone(),put:async(k,r)=>{
    const bytes=await r.arrayBuffer();writes.push({key:k,bytes:bytes.byteLength});
    if(k===slow&&held){reached();await blocked;if(fail)throw new DOMException('injected reject','QuotaExceededError')}
    rows.set(k,new Response(bytes,{headers:r.headers}));
  }};
  let online=true;
  const ctx=vm.createContext({URL,Request,Response,Headers,DOMException,AbortController,Date,ReadableStream,Uint8Array,setTimeout,clearTimeout,location:{origin:new URL(scope).origin},caches:{open:async()=>cache},self:{registration:{scope},addEventListener:(n,h)=>handlers[n]=h},
    fetch:async r=>{
      if(!online)throw Error('offline');fetches++;
      const bytes=r.url.endsWith('index.json')?15:(r.url===slow?16384:(typeof size==='function'?size(r.url):size));
      const body=new Uint8Array(bytes).fill(73),res=new Response(body,{headers:{'Content-Type':'application/octet-stream',...(misleading?{'Content-Length':'1'}:{})}});
      // Observe original clones only: a clone is retained persistence work.
      const clone=res.clone.bind(res);res.clone=()=>{admissions.push({url:r.url,bytes});return clone()};
      return res;
    }});
  vm.runInContext(code,ctx);
  const request=async k=>{let reply;handlers.fetch({request:{method:'GET',url:k,mode:'cors'},respondWith:p=>reply=p,waitUntil:p=>saves.push(p)});const r=await reply;assert.equal(r.status,200);const buf=new Uint8Array(await r.arrayBuffer());assert(buf.every(b=>b===73));return buf.length;};
  return {url,slow,index,worldIndex,rows,writes,admissions,request,entered,release,settle:async()=>Promise.all(saves),offline:()=>online=false,fetches:()=>fetches};
}
for(const scope of ['https://atlas.test/','https://atlas.test/maps/']){
 test('slow optional write cannot accumulate an unbounded queue, and index slots survive '+scope,async()=>{
   const h=harness(scope);await h.request(h.slow);await h.entered;
   const urls=Array.from({length:48},(_,i)=>h.url('fonts/rare-han-v1/'+(0x210+i).toString(16)+'.woff2'));
   const replies=await Promise.all([...urls,...Array(12).fill(urls[0]),h.index,h.worldIndex].map(h.request));
   assert.equal(replies.length,62);const pending=h.admissions.slice();h.release();await h.settle();
   assert.equal(pending.filter(x=>x.url===urls[0]).length,1,'duplicate persistence admitted while the same key is pending');
   assert.equal(pending.filter(x=>!x.url.endsWith('index.json')).length,32,'ordinary persistence task bound');
   assert(h.rows.has(h.index)&&h.rows.has(h.worldIndex),'essential offline index slots must not be crowded out');
   assert.equal(h.rows.size,34);
   const missed=urls.find(k=>!h.rows.has(k));assert(missed);await h.request(missed);await h.settle();h.offline();assert.equal(await h.request(missed),65536);
 });
 test('actual decoded body bytes limit optional retained copies, despite misleading length '+scope,async()=>{
   const h=harness(scope,{size:MiB,misleading:true,fail:true});await h.request(h.slow);await h.entered;
   const urls=Array.from({length:24},(_,i)=>h.url('fonts/world-v1/noto-sans-400-'+(0x310+i).toString(16)+'.woff2'));
   await Promise.all(urls.map(h.request));await h.request(h.index);h.release();await h.settle();
   let retained=h.writes.filter(x=>!x.key.endsWith('index.json')).reduce((n,x)=>n+x.bytes,0);
   assert(retained<=16*MiB,'committed optional copies exceeded decoded-byte budget: '+retained);
   assert(retained>=15*MiB,'candidate dropped normal recoverable fonts unnecessarily');
   assert(!h.rows.has(h.slow));assert(h.rows.has(h.index));
   const missed=urls.find(k=>!h.rows.has(k));assert(missed);await h.request(missed);await h.settle();h.offline();assert.equal(await h.request(missed),MiB);
 });
 test('single oversized font stays usable without retention and leaves admission reusable '+scope,async()=>{
   const h=harness(scope,{size:9*MiB});const giant=h.url('fonts/atlas-cjk-tc-v1.woff2');
   assert.equal(await h.request(giant),9*MiB);await h.settle();
   assert(!h.rows.has(giant),'oversize optional body should not persist');
   await h.request(h.index);await h.settle();assert(h.rows.has(h.index));
 });
 test('both real-size CJK asset sizes fit while the optional lane is busy '+scope,async()=>{
   const tcBytes=4549188,scBytes=4445976;
   const h=harness(scope,{size:url=>url.endsWith('-tc-v1.woff2')?tcBytes:scBytes,fail:true});
   const tc=h.url('fonts/atlas-cjk-tc-v1.woff2'),sc=h.url('fonts/atlas-cjk-sc-v1.woff2');
   await h.request(h.slow);await h.entered;
   assert.deepEqual(await Promise.all([h.request(tc),h.request(sc)]),[tcBytes,scBytes]);
   await h.request(h.index);await h.request(h.worldIndex);h.release();await h.settle();
   assert(!h.rows.has(h.slow));assert(h.rows.has(tc)&&h.rows.has(sc)&&h.rows.has(h.index)&&h.rows.has(h.worldIndex));
   await h.request(h.slow);await h.settle();h.offline();
   assert.deepEqual(await Promise.all([h.request(tc),h.request(sc),h.request(h.slow)]),[tcBytes,scBytes,16384]);
 });

}
