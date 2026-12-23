import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join,extname} from 'node:path';
const {chromium}=await import(process.env.ATLAS_PLAYWRIGHT_MODULE??'playwright');
const {installEmptyMapProviders,emptyReferenceFixture}=await import(process.env.ATLAS_BROWSER_FIXTURE_MODULE??'./scripts/checks/browser-renderer-fixture.mjs');
import {createHash} from 'node:crypto';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
const source=JSON.parse(await readFile('fixture-cross-data.json','utf8')),receipt=JSON.parse(await readFile('fixture-cross-receipt.json','utf8'));
const P='standard_railway_text_stations';
const prior=resolve(process.env.ATLAS_PROJECTION_FIXTURE_DIR??'fixture/site');
const glyphs=resolve(process.env.ATLAS_GLYPH_FIXTURE_DIR??'fixture/glyphs');
const sr=source.stations.sukh; const extra=[{type:'Feature',properties:{...sr.provider,id:'way-900000001-train-station'},geometry:{type:'Point',coordinates:[sr.anchor[0]-.00065,sr.anchor[1]+.00010]}},{type:'Feature',properties:{...sr.provider,id:'relation-900000002-train-station'},geometry:{type:'Point',coordinates:[sr.source[0]+.00055,sr.source[1]-.00010]}}];
const provider=geojsonvt({type:'FeatureCollection',features:extra.concat(Object.values(source.stations).flatMap(s=>[{type:'Feature',properties:{...s.provider,osm_version:s.version},geometry:{type:'Point',coordinates:s.source}},{type:'Feature',properties:{...s.provider,id:'way-9999'+s.id+'-train-station',name:'Independent station',feature:'station'},geometry:{type:'Point',coordinates:[s.source[0]+.00040,s.source[1]+.00040]}}]))},{maxZoom:18,indexMaxZoom:10,indexMaxPoints:0,tolerance:0,extent:4096,buffer:64});
const rail=geojsonvt({type:'FeatureCollection',features:source.rails},{maxZoom:18,indexMaxZoom:10,indexMaxPoints:0,tolerance:0,extent:4096,buffer:64});
const payload=(idx,layer,z,x,y)=>{let t=idx.getTile(z,x,y);return t?Buffer.from(vtpbf.fromGeojsonVt({[layer]:t},{version:2,extent:4096})):Buffer.alloc(0)};
const sha=b=>createHash('sha256').update(b).digest('hex');
const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.geojson':'application/geo+json','.webmanifest':'application/manifest+json','.png':'image/png','.woff2':'font/woff2','.svg':'image/svg+xml'};
let trace=[],outside=[],failDestination=false,appErrors=[];
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost'),[,scope,...parts]=url.pathname.split('/'),p=parts.join('/')||'index.html';
 if(!['base','candidate','default','broken','old'].includes(scope)||p.includes('..'))return res.writeHead(404).end();
 const send=(b,type)=>res.writeHead(200,{'content-type':type,'content-length':b.length,'cache-control':'no-store'}).end(b);
 if(p==='station-projection-deployment.mjs' && ['candidate','broken','old'].includes(scope)){
  const binding={fixture:true,receipt:structuredClone(receipt.receipt),canonicalBinding:receipt.binding};if(scope==='broken')binding.receipt.manifestSHA256='0'.repeat(64);
  return send(Buffer.from('export const stationProjectionBinding='+JSON.stringify(binding)+';'),'text/javascript');
 }
 if(p.startsWith('data/station-projections/')){
  try{const b=await readFile(join(prior,p));trace.push({scope,path:p,bytes:b.length,sha:sha(b)});return send(b,types[extname(p)]||'application/octet-stream')}catch{return res.writeHead(404).end()}
 }
 if(p.startsWith('data/')){let r=emptyReferenceFixture('/'+p);if(r)return send(r.json?Buffer.from(JSON.stringify(r.json)):r.body,r.contentType||'application/json');if(p.endsWith('/index.json'))return send(Buffer.from(JSON.stringify({tiles:[],bundles:[],zoom:3})),'application/json');return res.writeHead(404).end()}
 try {
  let target=join('site',p);
  if(scope==='base' && ['app.mjs','station-world.mjs','shared-tile-protocols.mjs','index.html','sw.js'].includes(p))target=join('source',p);
  if(p==='major-stations.geojson')return send(Buffer.from('{"type":"FeatureCollection","features":[]}'),'application/geo+json');
  let b=await readFile(target);
 if(scope==='old'&&p==='app.mjs')b=Buffer.from(b.toString().replaceAll('maplibre-gl-5.24.0-atlas.16-station-ownership.js','maplibre-gl-5.24.0-atlas.15-station-candidate.js').replaceAll('sha256-VsrofP0JYkZoUr4sNnXyFKAp9rbhc3YDsdOlKNZDXmM=','sha256-avSj9kgxbuWhsRVhWM7Vd8HW8k/eOXXpQ18DSsLfPwE='));
  if(p==='index.html'&&['candidate','broken','old'].includes(scope))b=Buffer.from(b.toString().replace('<html ','<html data-station-projection="qualified" '));
  // Test-only instrumentation of the actual constructor; align every arm.
  if(p==='app.mjs'&&['base','default'].includes(scope))b=Buffer.from(b.toString().replace('map._atlasRetainTileRead = labelProtocols.retainTileRead;','map._atlasRetainTileRead = labelProtocols.retainTileRead;window.__atlasFixtureMap=map;'));
  return send(b,types[extname(p)]||'application/octet-stream');
 }catch{return res.writeHead(404).end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port+'/';
const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM_EXECUTABLE??chromium.executablePath(),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const context=await browser.newContext({viewport:{width:960,height:640},deviceScaleFactor:1,serviceWorkers:'block'});
await installEmptyMapProviders(context,origin,{firstParty:'network'});
// Last route is more specific; everything remains fulfilled in-browser or same loopback.
await context.route('**/*',async route=>{
 const url=new URL(route.request().url()),path=url.pathname;if(url.href.startsWith(origin))return route.fallback();
 if(url.origin==='https://openrailwaymap.app'){
   const key=/^\/([^/]+)\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/.exec(path);
   if(key){
    const [dataset,z,x,y]=key.slice(1);let b=Buffer.alloc(0);
    if(dataset.startsWith(P+',')||dataset===P){
      if(failDestination&&+z===16&&+x===52100&&+y===22159){trace.push({provider:dataset,z:+z,x:+x,y:+y,status:503});return route.fulfill({status:503,body:'controlled destination unavailable'})}
      b=payload(provider,P,+z,+x,+y);
    }else if(dataset.startsWith('railway_line_high'))b=payload(rail,'railway_line_high',+z,+x,+y);
    trace.push({provider:dataset,z:+z,x:+x,y:+y,lang:url.searchParams.get('lang'),bytes:b.length,status:200});
    return route.fulfill({contentType:'application/x-protobuf',body:b});
   }
 }
 if(path.includes('/fonts/')){
   try{return route.fulfill({contentType:'application/x-protobuf',body:await readFile(join(glyphs,path.split('/').at(-1)))})}catch{}
 }
 return route.fallback();
});
const allNetwork=[];context.on('request',r=>{let scope;try{scope=new URL(r.frame().page().url()).pathname.split('/')[1]}catch{}allNetwork.push({url:r.url(),scope})});
await context.addInitScript(()=>{
 window.__projEvents=[];
 addEventListener('atlas-fixture-projection',e=>window.__projEvents.push(e.detail));
});
const result={browser:browser.version(),cases:[],trace,appErrors};
const id=source.stations.tolgoit.provider.id;
const loc=source.stations.tolgoit.anchor;
async function state(page,target='tolgoit'){
 return page.evaluate(({s})=>{
  const m=window.__atlasFixtureMap;if(!m)return null;
  const f=m.queryRenderedFeatures([[0,0],[m.getCanvas().clientWidth,m.getCanvas().clientHeight]]).filter(x=>x.properties?.id===s.provider.id);
  const projected=f.filter(x=>x.properties.atlas_join_generation),raw=f.filter(x=>!x.properties.atlas_join_generation);
  const fmt=a=>a.map(x=>({layer:x.layer.id,source:x.source,point:x.geometry.coordinates,tile:[x._z,x._x,x._y],properties:{id:x.properties.id,name:x.properties.atlas_name,language:x.properties.atlas_language,sourceLon:x.properties.atlas_join_source_lon}}));
  const paint=['station-stations-dots','station-stations-dots-joined'].filter(l=>m.getLayer(l)).map(l=>({id:l,radius:m.getPaintProperty(l,'circle-radius'),stroke:m.getPaintProperty(l,'circle-stroke-width'),opacity:m.getPaintProperty(l,'circle-stroke-opacity'),visibility:m.getLayoutProperty(l,'visibility')}));
  const markers=f.filter(x=>x.layer.id.startsWith('station-stations-dots')).map(x=>{const p=m.project(x.geometry.coordinates),q=m.project(s.anchor);return {layer:x.layer.id,error:Math.hypot(p.x-q.x,p.y-q.y)}});
  return {ready:document.body.dataset.mapReady==='true',projection:m.getProjection()?.type,rawURL:m.getSource('stations')?.tiles,zoom:m.getZoom(),loaded:m.loaded(),styleLoaded:m.isStyleLoaded(),source:!!m.getSource('stations_join'),moving:m.isMoving(),projected:fmt(projected),raw:fmt(raw),markers,paint,events:window.__projEvents.slice(-70),bodyStatus:document.querySelector('#map-status')?.textContent};
 },{s:source.stations[target]});
}
async function open(scope,target='tolgoit',zoom=17.3){
 const page=await context.newPage();page.on('pageerror',e=>{appErrors.push({scope,error:String(e.stack??e)})});page.on('console',m=>{if(m.type()==='error')console.log('PAGE',scope,m.text().slice(0,200))});
 const s=source.stations[target];await page.goto(origin+scope+'/?background=plain&stations=1&names=1&relief=0&transport=0&destinations=0&constraints=0&detail=0#'+zoom+'/'+s.anchor[1]+'/'+s.anchor[0]);
 await page.waitForFunction(()=>window.__atlasFixtureMap&&document.body.dataset.mapReady==='true',null,{timeout:25000});
 return page;
}
async function settle(page,target,joined){for(let i=0;i<80;i++){let s=await state(page,target);if(s&&s.markers.length&&(!joined||s.projected.length)&&!s.moving){await page.waitForTimeout(900);return state(page,target)}await page.waitForTimeout(250)}throw Error('settle failed '+JSON.stringify(await state(page,target)))}


const measured={arms:[]};let error;
const ids=[source.stations.sukh.provider.id,'way-900000001-train-station','relation-900000002-train-station'];
async function snapshot(p){
 return p.evaluate(ids=>{
  const m=window.__atlasFixtureMap,tm=m.style.tileManagers.stations,all=m.queryRenderedFeatures([[0,0],[960,640]]).filter(x=>ids.includes(x.properties?.id)&&x.layer.id.startsWith('station-stations-dots'));
  return {zoom:m.getZoom(),center:m.getCenter().toArray(),tiles:tm.getVisibleCoordinates(false).map(t=>[t.canonical.z,t.canonical.x,t.canonical.y,t.wrap]),counts:ids.map(id=>all.filter(f=>f.properties.id===id).map(f=>({tile:[f._z,f._x,f._y],layer:f.layer.id,point:f.geometry.coordinates}))),status:document.querySelector('#map-status')?.textContent,events:window.__projEvents.slice(-8)};
 },ids)
}
try{
 for(const scope of ['old','candidate']){
  failDestination=false;
  const p=await open(scope,'sukh',15.2);await settle(p,'sukh',true);
  const arm={scope,initial:await snapshot(p)};measured.arms.push(arm);
  failDestination=true;
  await p.evaluate(ids=>{
   const m=window.__atlasFixtureMap;window.__motionFrames=[];
   window.__motionHandler=()=>{
    if(window.__motionFrames.length>=100)return;
    const f=m.queryRenderedFeatures([[0,0],[960,640]]).filter(x=>ids.includes(x.properties?.id)&&x.layer.id.startsWith('station-stations-dots'));
    window.__motionFrames.push({ms:performance.now(),z:m.getZoom(),n:ids.map(id=>f.filter(x=>x.properties.id===id).length)});
   };m.on('render',window.__motionHandler);m.easeTo({zoom:16.2,duration:350});
  },ids);
  await p.waitForTimeout(2350);
  arm.failed=await snapshot(p);
  arm.frames=await p.evaluate(()=>{let m=window.__atlasFixtureMap;m.off('render',window.__motionHandler);return window.__motionFrames});
  arm.failedPNG=sha(await p.locator('canvas.maplibregl-canvas').screenshot({path:scope+'-failure.png'}));
  const c=arm.failed.counts;
  console.log('FAILED',scope,JSON.stringify(c),'frames',arm.frames.length,'max',Math.max(...arm.frames.map(f=>f.n[0])));
  assert.equal(c[0].length,scope==='old'?2:1);
  assert(c[1].some(x=>x.tile[0]===15),'missing-child parent-only same-name station lost');
  assert(c[2].some(x=>x.tile[0]===16),'loaded-child same-name station lost');
  if(scope==='candidate'){
   failDestination=false;
   const center=arm.failed.center,zoom=arm.failed.zoom,deadline=Date.now()+16000;
   let settled;
   do{await p.waitForTimeout(400);settled=await snapshot(p);if(settled.counts[0].some(x=>x.layer.endsWith('-joined')))break;}while(Date.now()<deadline)
   arm.stationary=settled;
   arm.stationaryRecoveryRequests=trace.filter(x=>x.status===200&&x.z===16&&x.x===52100&&x.y===22159&&x.provider?.startsWith(P)).length;
   assert.equal(settled.zoom,zoom);assert.deepEqual(settled.center,center);
   console.log('RECOVERY',JSON.stringify(settled),'recover requests',arm.stationaryRecoveryRequests);
   arm.stationaryPNG=sha(await p.locator('canvas.maplibregl-canvas').screenshot({path:'candidate-recovery.png'}));
  }
  await p.close();
 }
 assert.equal(appErrors.length,0);
}catch(e){error=String(e.stack??e);console.error(error)}
finally{measured.error=error;measured.trace=trace;measured.errors=appErrors;await writeFile('ownership-stress-results.json',JSON.stringify(measured,null,2));await browser.close();server.close()}
if(error)process.exitCode=1;
