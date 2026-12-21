import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createServer} from 'node:http';
import {firefox} from 'playwright';
import {fixtureIdentity,stageManifestIdentity} from './stage-manifest-identity.mjs';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {mercatorLocation, stationOverviewData} from './scripts/station-overview.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const point=(id,lon,lat)=>({id:'node-'+id,osm_id:id,osm_type:'node',lon,lat,feature:'station',station:'train',name:'Station '+id});
const A=stationOverviewData([point(91001,30,28)]);
const B=stationOverviewData([point(92002,30.003,28.003)]);
assert.deepEqual(A.index,B.index);
assert.deepEqual(A.manifest,B.manifest);
const xy=mercatorLocation(30,28,6).map(Math.floor);
const key='6/'+xy.join('/');
const path='3/'+xy.map(x=>x>>3).join('/')+'.bundle.gz';
const a=A.archives.get(path), b=B.archives.get(path);
const raw=gunzipSync(a), repacked=gzipSync(raw,{level:1});
assert.notEqual(hash(a),hash(repacked));
assert.equal(hash(raw),hash(gunzipSync(repacked)));
const identities=new Map();
for(const snapshot of [A,B]){
  const dir=await mkdtemp(join(tmpdir(),'atlas-staged-stations-'));
  try{
    for(const [path,bytes] of snapshot.archives){
      await mkdir(dirname(join(dir,path)),{recursive:true});
      await writeFile(join(dir,path),bytes);
    }
    const manifestPath=join(dir,'manifest.json');
    const original=JSON.stringify({...snapshot.manifest,pendingRegions:0,completedRegions:56});
    await writeFile(manifestPath,original);
    await writeFile(join(dir,'index.json'),JSON.stringify(snapshot.index));
    const id=await stageManifestIdentity(dir);
    assert.deepEqual(id,await fixtureIdentity(snapshot));
    assert.deepEqual(id,JSON.parse(await readFile(manifestPath,'utf8')).memberIdentity);
    identities.set(snapshot,id);
    await writeFile(join(dir,path),Buffer.from('not gzip'));
    await writeFile(manifestPath,original);
    await assert.rejects(()=>stageManifestIdentity(dir));
    assert.equal(await readFile(manifestPath,'utf8'),original);
    await rm(join(dir,path));
    await assert.rejects(()=>stageManifestIdentity(dir));
    assert.equal(await readFile(manifestPath,'utf8'),original);
  } finally {await rm(dir,{recursive:true,force:true});}
}
function manifest(s,variant){
  const meta={...s.manifest,pendingRegions:0,completedRegions:56};
  if(variant!=='legacy')meta.memberIdentity=structuredClone(identities.get(s));
  if(variant==='malformed')meta.memberIdentity.sha256Atb1={};
  return meta;
}
let arm,trace=[];
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  const reply=(status,type,body,encoding)=>res.writeHead(status,{'content-type':type,'cache-control':'no-store',...(encoding?{'content-encoding':encoding}:{})}).end(body);
  if(url.pathname==='/')return reply(200,'text/html','<!doctype html><title>Station identity test</title>');
  if(/^\/(styles|candidate)\/[a-z0-9-]+\.mjs$/.test(url.pathname)){
    try{return reply(200,'text/javascript',await readFile('.'+url.pathname));}catch{return reply(404,'text/plain','not found');}
  }
  if(!url.pathname.startsWith('/fixture/'))return reply(404,'text/plain','not a fixture');
  const data=url.pathname.replace(/^\/fixture\//,'');
  trace.push(data);
  if(data==='manifest.json')return reply(200,'application/json',JSON.stringify(manifest(arm.header,arm.variant)));
  if(data==='index.json')return reply(200,'application/json',JSON.stringify(arm.header.index));
  if(data===path){
    let member = arm.delivery[Math.min(arm.delivery.length-1,arm.calls++)];
    if(member==='503')return reply(503,'text/plain','unavailable');
    if(member==='raw')return reply(200,'application/octet-stream',raw);
    if(member==='http')return reply(200,'application/octet-stream',repacked,'gzip');
    if(member==='repacked')return reply(200,'application/gzip',repacked);
    return reply(200,'application/gzip',member==='A'?a:b);
  }
  return reply(404,'text/plain','wrong path');
});

await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
let browser;
try{
  browser=await firefox.launch({headless:true,executablePath:process.env.FIREFOX_EXECUTABLE});
  const page=await browser.newPage({viewport:null});
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  async function run(which,header,delivery,expected,{variant='strict',tile=key}={}){
    arm={header,delivery,variant,calls:0};trace=[];
    const result=await page.evaluate(async({which,tile,count})=>{
      const {prepareWorldStationOverlay}=await import('/'+which+'/station-world.mjs');
      const prepared=await prepareWorldStationOverlay({root:new URL('/fixture/',location.href),logger:{warn(){}}});
      if(!prepared)return null;
      let resolve;
      prepared.register({addProtocol(_name,handler){resolve=handler;}});
      const outputs=[];
      for(let i=0;i<count;i++){
        try {
          const {data}=await resolve({url:'stationworldtiles://'+tile},new AbortController());
          outputs.push(Array.from(new Uint8Array(data)));
        } catch(e){outputs.push(e.message);}
      }
      return {qualified:prepared.memberIdentityVerifiedOnRead??false,outputs};
    },{which,tile,count:expected?.length??1});
    if(expected===null){
      assert.equal(result,null);assert.deepEqual(trace,['manifest.json','index.json']);
      return {prepared:false,trace};
    }
    assert.equal(result.qualified,which==='candidate'&&variant==='strict');
    const actual=result.outputs.map(payload=>{
      if(typeof payload==='string')return payload;
      if(!payload.length)return 'empty';
      const vt=new VectorTile(new Pbf(Uint8Array.from(payload)));
      return vt.layers.atlas_station_points.feature(0).properties.id;
    });
    assert.deepEqual(actual,expected);
    assert.deepEqual(trace,['manifest.json','index.json',
      ...Array.from({length:tile===key?delivery.length:0},()=>path)]);
    return {qualified:result.qualified,actual,trace};
  }
  const cases={};
  const idA='node-91001',idB='node-92002',mismatch='Station bundle does not belong to the selected release';
  cases.oldAcceptsMixAB=await run('styles',A,['B'],[idB]);
  cases.oldAcceptsMixBA=await run('styles',B,['A'],[idA]);
  cases.coherentA=await run('candidate',A,['A'],[idA,idA]);
  cases.coherentB=await run('candidate',B,['B'],[idB]);
  cases.httpContentEncoding=await run('candidate',A,['http'],[idA]);
  cases.repackedGzipFile=await run('candidate',A,['repacked'],[idA]);
  cases.rawAtb1=await run('candidate',A,['raw'],[idA]);
  cases.mixedABRetry=await run('candidate',A,['B','A'],[mismatch,idA]);
  cases.mixedBA=await run('candidate',B,['A'],[mismatch]);
  cases.unavailableRetry=await run('candidate',A,['503','A'],['Tile bundle returned 503',idA]);
  cases.absentFromIndex=await run('candidate',A,[],['empty'],{tile:'6/0/0'});
  cases.legacyManifest=await run('candidate',A,['A'],[idA],{variant:'legacy'});
  cases.malformedIdentity=await run('candidate',A,[],null,{variant:'malformed'});
  console.log(JSON.stringify({firefox:browser.version(),staging:{coherent:2,corruptRejected:2,missingRejected:2},path,key,wireBytes:{original:a.length,repacked:repacked.length,atb1:raw.length},cases},null,2));
}finally{await browser?.close();server.close();}

