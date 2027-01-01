import test from 'node:test';
import assert from 'node:assert/strict';
import {FetchSource,EtagMismatch} from 'pmtiles';
import {createBasemapSourceFactory} from '../styles/basemap-range-source.mjs';
function mock(chunks,headers={},status=206) {
 let pulls=0,cancelled=false;
 const body = new ReadableStream({pull(c){if(pulls>=chunks.length)c.close();else c.enqueue(chunks[pulls++]);},cancel(){cancelled=true;}},{highWaterMark:0});
 const response = {status,headers:new Headers(headers),body,arrayBuffer:async()=>{const rd=body.getReader();const a=[];while(true){const r=await rd.read();if(r.done)break;a.push(r.value);}return Uint8Array.from(a.flatMap(x=>[...x])).buffer}};
 const src=createBasemapSourceFactory({FetchSource,EtagMismatch},{fetcher:async()=>response})('https://fixture.test/archive');
 return {src,get pulls(){return pulls},get cancelled(){return cancelled}};
}
const bytes=n=>Uint8Array.from({length:n},(_,i)=>i);
for(const headers of [{},{'Content-Range':'bytes 100-103/99'+'9'}])test('oversize chunked body does not read remainder: '+JSON.stringify(headers),async()=>{
 const m=mock(Array.from({length:64},()=>bytes(2)),headers);
 await assert.rejects(m.src.getBytes(100,4),{name:'ProviderDataError'});
 assert.equal(m.pulls,3);assert.equal(m.cancelled,true);
});
test('known-length short body rejects, exact fragmented response remains byte-identical',async()=>{
 const m=mock([bytes(2),bytes(2)],{'content-range':'bytes 100-103/999'});
 assert.deepEqual([...new Uint8Array((await m.src.getBytes(100,4)).data)],[0,1,0,1]);
 await assert.rejects(mock([bytes(2)],{'content-range':'bytes 100-103/999'}).src.getBytes(100,4),{name:'ProviderDataError'});
});
test('unknown length offset-zero small archive is allowed, but oversize cannot be consumed',async()=>{
 assert.equal((await mock([bytes(2)]).src.getBytes(0,4)).data.byteLength,2);
 const m=mock([bytes(2),bytes(2),bytes(2),bytes(2)]);
 await assert.rejects(m.src.getBytes(0,4),{name:'ProviderDataError'});assert.equal(m.pulls,3);assert.ok(m.cancelled);
});
test('validated small-archive length is the admission limit even compared to larger requested range',async()=>{
 const m=mock([bytes(2),bytes(2),bytes(2)],{'content-range':'bytes 0-1/2'});
 await assert.rejects(m.src.getBytes(0,16384),{name:'ProviderDataError'});assert.equal(m.pulls,2);assert.ok(m.cancelled);
});
test('abort cancels pending reader on a custom fetcher that does not bind fetch signal',async()=>{
 let started,cancelled=false;const entered=new Promise(r=>started=r);
 let pullCount=0;const body=new ReadableStream({pull(c){if(pullCount++===0)c.enqueue(bytes(2));else {started();return new Promise(()=>{});}},cancel(){cancelled=true}},{highWaterMark:0});
 const src=createBasemapSourceFactory({FetchSource,EtagMismatch},{fetcher:async()=>({status:206,headers:new Headers(),body,arrayBuffer:()=>new Promise(()=>{})})})('https://fixture.test/archive');
 const controller=new AbortController(), pending=src.getBytes(100,4,controller.signal);
 await entered;controller.abort();await assert.rejects(pending,{name:'AbortError'});assert.equal(cancelled,true);
});
test('one view of pooled buffer copies only its requested bytes',async()=>{
 const m=mock([new Uint8Array([255,1,2,255]).subarray(1,3)]);
 const got=(await m.src.getBytes(100,2)).data;assert.equal(got.byteLength,2);assert.deepEqual([...new Uint8Array(got)],[1,2]);
});
test('same archive can read valid range after rejecting overlong response; no poisoned reader or response cache',async()=>{
 let calls=0,cancelled=false;
 const src=createBasemapSourceFactory({FetchSource,EtagMismatch},{fetcher:async()=>{
  const bad=++calls===1;
  let n=0;
  const body=new ReadableStream({pull(c){if(n++===(bad?64:2)){c.close();return;}c.enqueue(bytes(2));},cancel(){cancelled=true;}},{highWaterMark:0});
  return {status:206,headers:new Headers({'etag':'"same"' }),body};
 }})('https://fixture.test/archive');
 await assert.rejects(src.getBytes(100,4),{name:'ProviderDataError'});assert.equal(cancelled,true);
 const r=await src.getBytes(100,4,undefined,'"same"');assert.deepEqual([...new Uint8Array(r.data)],[0,1,0,1]);assert.equal(r.etag,'"same"');assert.equal(calls,2);
});
