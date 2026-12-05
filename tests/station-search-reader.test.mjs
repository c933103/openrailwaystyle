import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {createStationSearchReader} from '../styles/station-search-reader.mjs';
import {stationKeyPack,stationQueryKey,stationExactKey} from '../styles/station-search-keys.mjs';
const generation='a'.repeat(64), root='https://atlas.example/rail/data/station-search/';
const key=stationQueryKey('Taoyuan'), pack=stationKeyPack(key), start=175;
const station=['way-123',121.23,25.05,'station','train','桃園',{'name:en':'Taoyuan','name:etymology':'Ignored'},{operator:'TRA'}];
const json=x=>new Response(JSON.stringify(x));
function setup(options={}){
  const calls=[];let rangeBodyRead=0;
  const data=options.data??{schema:1,generation,rows:[station]};
  const payload=gzipSync(JSON.stringify(data));
  const end=start+payload.length-1;
  const rootPath='/rail/data/station-search/';
  const reader=createStationSearchReader({root,fetcher:async (url,opts)=>{
    calls.push([url,opts]); const p=new URL(url);
    if(p.pathname===rootPath+'manifest.json')return options.off?new Response(null,{status:404}):json({schema:1,generation,cap:98304});
    if(p.pathname===rootPath+generation+'/'+pack+'.json')return json({schema:1,generation:options.stale?'b'.repeat(64):generation,entries:options.entries??{[key]:[start,payload.length,1]}});
    assert.equal(p.pathname,rootPath+generation+'/'+pack+'.pack');
    assert.equal(opts.headers.Range,'bytes='+start+'-'+end);
    const body=options.noRange ? new ReadableStream({pull(c){++rangeBodyRead;c.enqueue(new Uint8Array(200));c.close();}},{highWaterMark:0}) : payload;
    return new Response(body,{status:options.noRange?200:206,headers:{'Content-Range':options.wrongRange?'bytes 1-9/10':'bytes '+start+'-'+end+'/'+(end+1),...(options.encoding?{'Content-Encoding':'gzip'}:{})}});
  }});
  return {calls,reader,get rangeBodyRead(){return rangeBodyRead;}};
}
test('station index reads only the selected range and preserves typed station fields',async()=>{
 const f=setup();assert.equal(f.calls.length,0);
 const result=await f.reader('Taoyuan');
 assert.equal(result.status,'complete');
 assert.deepEqual(result.features,[{type:'Feature',properties:{id:'way-123',name:'桃園','name:en':'Taoyuan',feature:'station',station:'train',state:'present',operator:'TRA'},geometry:{type:'Point',coordinates:[121.23,25.05]}}]);
 assert.equal(f.calls.length,3);
 assert.ok(f.calls.every(([,o])=>o.redirect==='error'));
 await f.reader('Taoyuan'); assert.equal(f.calls.length,5,'generation directory reused');
});
test('legacy, missing and broad are not conflated; malformed range, generation or row fails closed',async()=>{
 for(const [args,expected,n] of [[{off:true},'off',1],[{entries:{}},'complete',2],[{entries:{[key]:null}},'broad',2],[{stale:true},'unavailable',2],[{noRange:true},'unavailable',3],[{wrongRange:true},'unavailable',3],[{encoding:true},'unavailable',3],[{data:{schema:1,generation:'c'.repeat(64),rows:[station]}},'unavailable',3],[{data:{schema:1,generation,rows:[[...station.slice(0,1),999,...station.slice(2)]]}},'unavailable',3]]){
  const f=setup(args);
  assert.deepEqual(await f.reader('Taoyuan'),{status:expected,features:[]});
  assert.equal(f.calls.length,n);
  assert.equal(f.rangeBodyRead,0,'full-file response is not read');
 }
 const f=setup();assert.deepEqual(await f.reader('東'),{status:'off',features:[]});assert.equal(f.calls.length,0);
});
test('slow index respects its deadline and existing parent cancellation',async()=>{
 let observed=0;
 const fetcher=async (_,opts)=>{observed++; return new Promise((resolve,reject)=>{
   opts.signal.throwIfAborted();
   opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true});
 });};
 const reader=createStationSearchReader({root,fetcher,limitMs:5});
 assert.equal((await reader('Tokyo')).status,'unavailable');
 const parent=AbortSignal.abort();
 assert.equal((await reader('Tokyo',parent)).status,'unavailable');
 assert.equal(observed,2);
});

test('capped prefix can return exact-name rows without implying completeness',async()=>{
 const len=gzipSync(JSON.stringify({schema:1,generation,rows:[station]})).length;
 const f=setup({entries:{[key]:null,[stationExactKey('Taoyuan')]:[start,len,1]}});
 const exact=await f.reader('  TAOYUAN  ');
 assert.equal(exact.status,'broad');
 assert.equal(exact.features[0].properties.id,'way-123');
 assert.equal(f.calls.length,3);
 assert.deepEqual(await f.reader('Taoyuan east'),{status:'broad',features:[]});
 assert.equal(f.calls.length,4,'no extra range without an exact key');
});
