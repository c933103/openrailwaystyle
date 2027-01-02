// Browser transport qualification of the exact station overlay reader. No
// public provider, real station source, WebGL or map-paint claim is involved.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {launchBrowser} from './browser.mjs';
import {encodeBundle} from '../styles/tile-bundles.mjs';

const engine=process.env.TEST_ENGINE??'chromium';
assert(['chromium','firefox','webkit'].includes(engine));
const sha=b=>createHash('sha256').update(b).digest('hex');
const json=v=>Buffer.from(JSON.stringify(v));
const index=json({zoom:3,bundles:['0/0']});
const bundle=encodeBundle(new Map([['3/0/0',Uint8Array.of(1,2,3)]]));
const bundleHash=sha(bundle),indexHash=sha(index);
const manifest={complete:true,schema:1,license:'ODbL-1.0',minzoom:3,maxzoom:7,stations:1,tiles:1,
 bundles:1,polar:0,pendingRegions:0,completedRegions:32,
 memberIdentity:{version:1,sha256Index:indexHash,sha256Atb1:{'0/0':bundleHash}}};
function fixture(assembly,latitude){
 const stationSha256=sha(json({assembly}));
 const decoded=json({schema:1,assembly,stationSha256,
  stations:[{id:'node-44',coordinates:[5,latitude],stop:'node-55',ways:['way-66']}]});
 const encoded=gzipSync(decoded);
 const descriptor={schema:1,assembly,stationSha256,sha256:sha(encoded),decodedSHA256:sha(decoded),bytes:encoded.length};
 return {manifest:{...manifest,stationTrackAnchors:descriptor},decoded,encoded,alias:'anchors/'+descriptor.sha256+'.json.gz'};
}
const a=fixture('selected-A',5),b=fixture('selected-B',6);
let current=a;
const requests=[],unexpected=[];
const server=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 const send=(body,type='application/octet-stream',headers={})=>res.writeHead(200,{
  'content-type':type,'cache-control':'no-store','content-length':body.length,...headers}).end(body);
 try {
  if(req.method!=='GET')throw Error('Unexpected method');
  if(path==='/'||path==='/favicon.ico')return send(Buffer.from('<!doctype html><title>Station anchor fixture</title>'),'text/html');
  if(/^\/[a-z0-9-]+\.mjs$/.test(path)){
   return send(await readFile(new URL('../styles'+path,import.meta.url)),'text/javascript');
  }
  const match=/^\/fixture\/(default|raw|decoded|http-gzip|mixed|removed|invalid|refresh)\/(.+)$/.exec(path);
  if(!match)throw Error('Unexpected path');
  const [,scenario,member]=match;requests.push({scenario,member});
  if(member==='manifest.json'){
   const m=scenario==='refresh'?current.manifest:scenario==='removed'?manifest:scenario==='invalid'
    ?{...manifest,stationTrackAnchors:{...a.manifest.stationTrackAnchors,sha256:'invalid'}}:a.manifest;
   return send(json(m),'application/json');
  }
  if(member==='indexes/'+indexHash+'.json')return send(index,'application/json');
  if(member==='members/'+bundleHash+'/3/0/0.bundle.gz')return send(gzipSync(bundle));
  if(member===a.alias||member===b.alias){
   const selected=member===a.alias?a:b;
   if(scenario==='mixed')return send(b.encoded);
   if(scenario==='decoded')return send(selected.decoded,'application/json');
   if(scenario==='http-gzip')return send(selected.encoded,'application/json',{'content-encoding':'gzip'});
   return send(selected.encoded);
  }
  throw Error('Unexpected station member');
 }catch{unexpected.push(path);res.writeHead(404).end();}
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
const rows={};
try{
 browser=await launchBrowser({engine});
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);
 for(const [scenario,enabled,expected] of [
  ['default',false,null],['raw',true,5],['decoded',true,5],['http-gzip',true,5],
  ['mixed',true,null],['removed',true,null],['invalid',true,null],
 ]){
  const result=await page.evaluate(async({origin,scenario,enabled})=>{
   const {prepareWorldStationOverlay}=await import('/station-world.mjs');
   const overlay=await prepareWorldStationOverlay({root:new URL(origin+'/fixture/'+scenario+'/'),enableTrackAnchors:enabled,logger:{warn(){}}});
   if(!overlay)throw Error('Canonical overlay missing');
   const lookup=await overlay.loadTrackAnchors?.();let read;
   overlay.register({addProtocol(name,callback){if(name!=='stationworldtiles')throw Error('Wrong protocol');read=callback;}});
   const tile=await read({url:'stationworldtiles://3/0/0'},new AbortController());
   return {enabled:typeof overlay.loadTrackAnchors==='function',size:lookup?.size??0,
    coordinates:lookup?.get('node-44')?.coordinates??null,
    falseIdentity:lookup?.get('way-44')??null,tile:Array.from(new Uint8Array(tile.data))};
  },{origin,scenario,enabled});
  assert.deepEqual(result,{enabled,size:expected===null?0:1,coordinates:expected===null?null:[5,expected],falseIdentity:null,tile:[1,2,3]},scenario);
  rows[scenario]=result;
 }
 // Do not read the anchor until after the server manifest selects B. A's
 // immutable retained alias is still available, and B gets its own alias.
 await page.evaluate(async origin=>{
  const {prepareWorldStationOverlay}=await import('/station-world.mjs');
  window.old=await prepareWorldStationOverlay({root:new URL(origin+'/fixture/refresh/'),enableTrackAnchors:true});
 },origin);
 current=b;
 rows.refresh=await page.evaluate(async origin=>{
  const {prepareWorldStationOverlay}=await import('/station-world.mjs');
  const next=await prepareWorldStationOverlay({root:new URL(origin+'/fixture/refresh/'),enableTrackAnchors:true});
  return [(await window.old.loadTrackAnchors()).get('node-44').coordinates,(await next.loadTrackAnchors()).get('node-44').coordinates];
 },origin);
 assert.deepEqual(rows.refresh,[[5,5],[5,6]]);
 for(const scenario of ['default','removed','invalid'])
  assert(!requests.some(r=>r.scenario===scenario&&r.member.startsWith('anchors/')),scenario+' fetched an anchor');
 for(const scenario of ['raw','decoded','http-gzip','mixed'])
  assert.deepEqual(requests.filter(r=>r.scenario===scenario&&r.member.startsWith('anchors/')).map(r=>r.member),[a.alias],scenario);
 assert.deepEqual(requests.filter(r=>r.scenario==='refresh'&&r.member.startsWith('anchors/')).map(r=>r.member),[a.alias,b.alias]);
 assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 const report={scope:'synthetic loopback, actual browser reader, no painted geometry or provider coverage',engine,browser:browser.version(),rows,requests};
 await mkdir('browser-review',{recursive:true});await writeFile('browser-review/station-anchor-reader-'+engine+'.json',JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report));
}finally{
 try{await browser?.close();}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
}
