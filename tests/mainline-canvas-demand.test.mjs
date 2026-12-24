import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import vtPbf from 'vt-pbf';
import {flatCamera} from '../styles/flat-camera.mjs';
import {planFlatSourceTiles} from '../styles/flat-source-plan.mjs';
import {createFlatTileRequests} from '../styles/flat-tile-requests.mjs';
import {createFlatSourceLoader} from '../styles/flat-source-loader.mjs';
import {createSharedTileProtocols} from '../styles/shared-tile-protocols.mjs';
import {createReferenceReader} from '../styles/mainline-reference.mjs';

const id='railReference', layer='atlas_mainline_overview', generation='a'.repeat(24);
const sha=x=>createHash('sha256').update(x).digest('hex');
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}};
const source={type:'vector',tiles:['mainlinetiles://{z}/{x}/{y}'],tileSize:512,minzoom:0,maxzoom:6};
const view=(longitude,zoom=3.4,detail=0)=>planFlatSourceTiles(flatCamera({
 center:[longitude,20],zoom,width:320,height:250,
}),source,512,detail);
const keys=p=>p.map(t=>t.key);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(test,description){
 const deadline=Date.now()+1000;
 while(!test()){if(Date.now()>deadline)throw Error(description);await sleep(5)}
}
const tileKey=tile=>[tile.z,tile.x,tile.y].join('/');
const tileBytes=key=>gzipSync(vtPbf.fromGeojsonVt({[layer]:{features:[
 {type:2,tags:{id:key,classification:'main'},geometry:[[[300,900],[3800,900]]]},
]}},{version:2,extent:4096}));

function harness(plans,{holdMetadata=false,heldKeys=[]}={}){
 const metadata=deferred(), held=new Map(heldKeys.map(key=>[key,deferred()]));
 if(!holdMetadata)metadata.resolve();
 const values=new Map([...new Set(['0/0/0',...plans.flatMap(keys)])].map(key=>[key,tileBytes(key)]));
 const index=JSON.stringify({schema:1,complete:true,generation,tiles:[...values].map(([key,bytes])=>({key,bytes:bytes.length,sha256:sha(bytes)}))});
 const manifest=JSON.stringify({schema:1,complete:true,generation,minzoom:0,maxzoom:6,wayCount:values.size,license:'ODbL-1.0',
 oldestSource:'2026-11-25T00:00:00Z',newestSource:'2026-11-25T00:00:00Z',sources:Array(8).fill({source:'fixture'}),indexSha256:sha(index)});
 const transfers=[],demands=[];
 const reference=createReferenceReader({root:'https://reference.invalid/',fetcher:async url=>{
  const path=url.pathname.slice(1);
  if(path==='manifest.json'){transfers.push('manifest');await metadata.promise;return new Response(manifest)}
  if(path.endsWith('/index.json')){transfers.push('index');return new Response(index)}
  const key=path.split('/').slice(-3).join('/').replace('.pbf.gz','');
  assert.ok(values.has(key),'unexpected provider request '+key);transfers.push(key);
  if(held.has(key))await held.get(key).promise;
  return new Response(values.get(key));
 }});
 // The application registers the identical adapter for MapLibre and Canvas;
 // exercise the actual Canvas canonical-plan, queue, registry, loader and decoder.
 const protocols=createSharedTileProtocols();
 protocols.addProtocol('mainlinetiles',async(params,controller)=>{
  const key=params.url.slice('mainlinetiles://'.length);
  demands.push({key,signal:controller.signal});
  return {data:await reference.tile(key,controller.signal)};
 });
 const loader=createFlatSourceLoader({protocols,fetcher:()=>assert.fail('unexpected direct HTTP')});
 const queue=createFlatTileRequests({concurrency:2,
  load:({revision,canonical,controller})=>loader.load(revision,canonical,{pixelRatio:1,controller}),
  dispose:value=>value.vector.release(),
 });
 const plan=tiles=>queue.update(new Map([[id,{revision:source,tiles}]]));
 const frame=()=>queue.snapshot().frame.get(id)??[];
 const settled=async tiles=>{
  await until(()=>frame().length===keys(tiles).length,'current Canvas tiles did not settle');
  const actual=frame().map(x=>[tileKey(x.tile),x.vector.layer(layer)[0].properties.id]);
  assert.deepEqual(actual,keys(tiles).map(k=>[k,k]));
  assert.deepEqual(queue.snapshot().errors,new Map());
 };
 const close=()=>{queue.close();metadata.resolve();for(const h of held.values())h.resolve()};
 return {plan,settled,frame,transfers,demands,metadata,held,close,reference};
}

test('Canvas cold metadata: pan retires obsolete physical admission, retained overlap and unseen return remain correct',async()=>{
 const A=view(-90), B=view(-50);
 const [gone,retained]=keys(A), [same,newKey]=keys(B);
 assert.equal(retained,same);
 const h=harness([A,B],{holdMetadata:true});
 try{
  h.plan(A);await until(()=>h.demands.length===2&&h.transfers.length===1,'initial two canonical demands');
  h.plan(B);
  await until(()=>h.demands.some(x=>x.key===newKey),'obsolete metadata consumer held a Canvas request lane');
  assert.equal(h.demands.find(x=>x.key===gone).signal.aborted,true);
  assert.equal(h.demands.find(x=>x.key===retained).signal.aborted,false);
  assert.deepEqual(h.transfers,['manifest']);
  h.metadata.resolve();await h.settled(B);
  assert.equal(h.transfers.includes(gone),false,'retired key must not be fetched by metadata continuation');
  h.plan(A);await h.settled(A);
  assert.equal(h.transfers.filter(x=>x===gone).length,1,'genuinely unseen return fetches once');
  assert.equal(h.transfers.filter(x=>x===retained).length,1,'retained overlap never refetched');
  assert.equal(h.transfers.filter(x=>x===newKey).length,1);
 }finally{h.close()}
});

test('Canvas rapid reversal: admitted shared physical request is reused after retirement; unseen next view gets a lane',async()=>{
 const A=view(-90),B=view(-50),C=view(45);
 const [a1,overlap]=keys(A),[,b3]=keys(B);
 const h=harness([A,B,C],{heldKeys:[b3]});
 try{
  h.plan(A);await h.settled(A);
  h.plan(B);await until(()=>h.transfers.includes(b3),'new viewport tile physical admission');
  h.plan(A);await h.settled(A);
  h.plan(B);await until(()=>h.demands.filter(x=>x.key===b3).length===2,'rapid return must join admitted held key');
  assert.equal(h.transfers.filter(x=>x===b3).length,1);
  // Both B requests retired, one physical fetch preserved. Current C must
  // still be able to enter before that held fetch is released.
  h.plan(C);await h.settled(C);
  assert.deepEqual(h.transfers.filter(x=>x===b3),[b3]);
  assert.equal(h.transfers.filter(x=>x===a1).length,1);
  assert.equal(h.transfers.filter(x=>x===overlap).length,1);
  h.held.get(b3).resolve();h.plan(B);await h.settled(B);
  assert.equal(h.transfers.filter(x=>x===b3).length,1);
 }finally{h.close()}
});

for(const [label,A,B] of [
 ['fractional zoom boundary',view(-50,3.9),view(-50,4.01)],
 ['detail step',view(-50,3.4,0),view(-50,3.4,1)],
 ['antimeridian wrap',view(179,3.4),view(-145,3.4)],
]){
 test('Canvas '+label+': no retired metadata demand reaches provider',async()=>{
  const current=new Set(keys(B)),obsolete=keys(A).filter(k=>!current.has(k));
  assert.ok(obsolete.length&&keys(B).some(k=>!keys(A).includes(k)));
  const h=harness([A,B],{holdMetadata:true});
  try{
   h.plan(A);await until(()=>h.demands.length===2,'initial bounded demand');
   h.plan(B);await until(()=>h.demands.some(x=>current.has(x.key)&&!keys(A).includes(x.key)),'new plan cannot wait for obsolete metadata');
   h.metadata.resolve();await h.settled(B);
   for(const key of obsolete)assert.ok(!h.transfers.includes(key),'obsolete '+key+' started');
   assert.equal(h.transfers.filter(x=>x==='manifest').length,1);
   assert.equal(h.transfers.filter(x=>x==='index').length,1);
  }finally{h.close()}
 });
}
