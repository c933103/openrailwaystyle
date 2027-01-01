import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {gzipSync} from 'node:zlib';
import {FetchSource,EtagMismatch,PMTiles,zxyToTileId} from 'pmtiles';
import vtpbf from 'vt-pbf';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {pmtilesBytesResponse} from '../scripts/pmtiles-browser-fixture.mjs';
import {createBasemapSourceFactory} from '../styles/basemap-range-source.mjs';
const namespace={FetchSource,EtagMismatch};
const marker=(i)=>gzipSync(vtpbf.fromGeojsonVt({rails:{features:[{type:2,id:11+i,tags:{name:i?'B':'A'},geometry:[[[100+i*200,200],[400+i*200,200]]]}]}}));
const a=marker(0),b=marker(1);
assert.equal(a.length,b.length);
assert.equal(zxyToTileId(1,0,0),1);assert.equal(zxyToTileId(1,0,1),2);
const root=Buffer.from([2,1,1,1,1,a.length,b.length,1,0]);
const metadata=Buffer.from('{"vector_layers":[{"id":"rails"}]}'),header=Buffer.alloc(127);
header.write('PMTiles');header[7]=3;
const metadataOffset=127+root.length,tileOffset=metadataOffset+metadata.length;
for(const [offset,value]of [[8,127],[16,root.length],[24,metadataOffset],[32,metadata.length],[40,tileOffset],[48,0],[56,tileOffset],[64,a.length+b.length],[72,2],[80,2],[88,2]])header.writeBigUInt64LE(BigInt(value),offset);
header[96]=1;header[97]=1;header[98]=2;header[99]=1;header[100]=1;header[101]=1;
for(const [offset,value]of [[102,-180],[106,-85],[110,180],[114,85]])header.writeInt32LE(value*1e7,offset);
const bytes=Buffer.concat([header,root,metadata,a,b]);
const signal=()=>new AbortController().signal;
function geom(r) {const l=new VectorTile(new Pbf(new Uint8Array(r.data))).layers.rails;const f=l.feature(0);return [f.id,f.properties.name,f.loadGeometry()[0].map(p=>[p.x,p.y])];}
const correct=[11,'A',[[100,200],[400,200]]],wrong=[12,'B',[[300,200],[600,200]]];
const expectedA='bytes='+tileOffset+'-'+(tileOffset+a.length-1);
async function fixture(t,mode){
 const requests=[];let active=mode;
 const server=createServer((req,res)=>{
   const range=req.headers.range;requests.push(range);
   let ans=pmtilesBytesResponse(bytes,range,'fixture-v1');
   if(range===expectedA&&active){
     const H={...ans.headers};
     if(active==='shifted') {H['content-range']='bytes '+(tileOffset+a.length)+'-'+(bytes.length-1)+'/'+bytes.length;ans={status:206,headers:H,body:b};}
     else if(active==='200') {delete H['content-range'];ans={status:200,headers:H,body:b};}
     else if(active==='short') {const bb=b.subarray(0,b.length-1);H['content-length']=String(bb.length);H['content-range']='bytes '+tileOffset+'-'+(tileOffset+bb.length-1)+'/'+bytes.length;ans={status:206,headers:H,body:bb};}
   }
   res.writeHead(ans.status,ans.headers);res.end(ans.body);
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 t.after(()=>{server.closeAllConnections();server.close()});
 const url='http://127.0.0.1:'+server.address().port+'/fixture.pmtiles';
 const factory=createBasemapSourceFactory(namespace);
 return {requests,url,make:()=>new PMTiles(factory(url)),recover:()=>active=null};
}
test('actual PMTiles receives expected native feature geometry from compliant range',async t=>{
 const f=await fixture(t,null),p=f.make();
 assert.deepEqual(geom(await p.getZxy(1,0,0,signal())),correct);
 assert.deepEqual(geom(await p.getZxy(1,0,1,signal())),wrong);
});
for(const mode of ['shifted','200','short'])test('wrong range '+mode+' is rejected rather than exposing another tile',async t=>{
 const f=await fixture(t,mode),p=f.make();
 await assert.rejects(p.getZxy(1,0,0,signal()),{name:'ProviderDataError'});
 assert.equal(f.requests.filter(x=>x===expectedA).length,1);
 f.recover();assert.deepEqual(geom(await f.make().getZxy(1,0,0,signal())),correct);
});
const response=(status,headers={},data=new ArrayBuffer(3))=>({status,headers:new Headers(headers),body:new ReadableStream({start(c){c.enqueue(new Uint8Array(data));c.close()}}),arrayBuffer:async()=>data});
function adapter(value){return createBasemapSourceFactory(namespace,{fetcher:async()=>value})('https://fixture.invalid/archive');}
test('CORS-hidden Content-Range retains exact-length 206 and bounded small offset-zero probe',async()=>{
 assert.equal((await adapter(response(206,{'content-length':'3'})).getBytes(9,3,signal())).data.byteLength,3);
 assert.equal((await adapter(response(206)).getBytes(0,16384,signal())).data.byteLength,3);
});
test('compliant offset-zero small archive may return 200 or clamped 206',async()=>{
 assert.equal((await adapter(response(200,{'content-length':'3'})).getBytes(0,16384,signal())).data.byteLength,3);
 assert.equal((await adapter(response(206,{'content-range':'bytes 0-2/3','content-length':'3'})).getBytes(0,16384,signal())).data.byteLength,3);
});
for(const [label,status,headers,length] of [
 ['bad unit',206,{'content-range':'items 9-11/20'},3],
 ['overlong',206,{'content-range':'bytes 9-12/20'},4],
 ['outside extent',206,{'content-range':'bytes 9-11/11'},3],
 ['short hidden partial',206,{},2],
 ['declared hidden partial',206,{'content-length':'2'},3],
 ['wrong body length',206,{'content-range':'bytes 9-11/20','content-length':'3'},2],
 ['bad content length',206,{'content-length':'NaN'},3],
 ['empty success',204,{},0],
])test(label+' rejects as invalid provider data',async()=>{
 await assert.rejects(adapter(response(status,headers,new ArrayBuffer(length))).getBytes(9,3,signal()),{name:'ProviderDataError'});
});
test('malformed or expansive 416 cannot start a second request',async()=>{
 for(const range of ['bytes */NaN','bytes */0','bytes */99999','bytes */3','bytes */-4']){
  let calls=0;const src=createBasemapSourceFactory(namespace,{fetcher:async()=>{calls++;return response(416,{'content-range':range})}})('https://fixture.invalid/archive');
  await assert.rejects(src.getBytes(0,3,signal()),{name:'ProviderDataError'});assert.equal(calls,1);
 }
});
