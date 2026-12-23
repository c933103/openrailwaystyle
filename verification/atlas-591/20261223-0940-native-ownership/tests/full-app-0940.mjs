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
const provider=geojsonvt({type:'FeatureCollection',features:Object.values(source.stations).flatMap(s=>[{type:'Feature',properties:{...s.provider,osm_version:s.version},geometry:{type:'Point',coordinates:s.source}},{type:'Feature',properties:{...s.provider,id:'way-9999'+s.id+'-train-station',name:'Independent station',feature:'station'},geometry:{type:'Point',coordinates:[s.source[0]+.00040,s.source[1]+.00040]}}])},{maxZoom:18,indexMaxZoom:10,indexMaxPoints:0,tolerance:0,extent:4096,buffer:64});
const rail=geojsonvt({type:'FeatureCollection',features:source.rails},{maxZoom:18,indexMaxZoom:10,indexMaxPoints:0,tolerance:0,extent:4096,buffer:64});
const payload=(idx,layer,z,x,y)=>{let t=idx.getTile(z,x,y);return t?Buffer.from(vtpbf.fromGeojsonVt({[layer]:t},{version:2,extent:4096})):Buffer.alloc(0)};
const sha=b=>createHash('sha256').update(b).digest('hex');
const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.geojson':'application/geo+json','.webmanifest':'application/manifest+json','.png':'image/png','.woff2':'font/woff2','.svg':'image/svg+xml'};
let trace=[],outside=[],failDestination=false,appErrors=[];
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost'),[,scope,...parts]=url.pathname.split('/'),p=parts.join('/')||'index.html';
 if(!['base','candidate','default','broken'].includes(scope)||p.includes('..'))return res.writeHead(404).end();
 const send=(b,type)=>res.writeHead(200,{'content-type':type,'content-length':b.length,'cache-control':'no-store'}).end(b);
 if(p==='station-projection-deployment.mjs' && ['candidate','broken'].includes(scope)){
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
  if(p==='index.html'&&['candidate','broken'].includes(scope))b=Buffer.from(b.toString().replace('<html ','<html data-station-projection="qualified" '));
  // Test-only instrumentation of the actual constructor; align every arm.
  if(p==='app.mjs'&&['base','default'].includes(scope))b=Buffer.from(b.toString().replace('map._atlasRetainTileRead = labelProtocols.retainTileRead;','map._atlasRetainTileRead = labelProtocols.retainTileRead;window.__atlasFixtureMap=map;'));
  if(p==='app.mjs')b=Buffer.from(b.toString().replace('flatSourceContext=flat;','flatSourceContext=flat;window.__atlasFixtureFlat=flat;'));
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
  const fmt=a=>a.map(x=>({layer:x.layer.id,source:x.source,point:x.geometry.coordinates,properties:{id:x.properties.id,name:x.properties.atlas_name,language:x.properties.atlas_language,sourceLon:x.properties.atlas_join_source_lon}}));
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
let error;
try{
 for(let scope of ['base','default','broken','candidate']){
  const page=await open(scope);if(scope==='broken')await page.waitForFunction(()=>window.__projEvents.some(e=>e.reason==='app-promotion-result'&&!e.ok));let r=await settle(page,'tolgoit',scope==='candidate');result.cases.push({case:scope,...r});console.log('STATE',scope,JSON.stringify({...r,events:r.events.slice(-5)}));
  assert.equal(Boolean(r.projected.length),scope==='candidate');
  if(scope==='candidate'){
   assert.equal(r.markers.length,1);assert(r.markers[0].error<.5);assert.equal(r.raw.length,0);assert(r.projected.some(x=>x.layer.includes('names')&&x.properties.name.includes('ᠲᠣᠯᠤᠭᠠᠢ')));assert(r.paint.find(x=>x.id.endsWith('-joined')).radius>3,'active joined layer must preserve viewport growth instead of resetting to 1');
   const point=await page.evaluate(s=>{let p=window.__atlasFixtureMap.project(s.anchor),box=window.__atlasFixtureMap.getCanvas().getBoundingClientRect();return [p.x+box.left,p.y+box.top]},source.stations.tolgoit);
   await page.mouse.click(...point);await page.waitForTimeout(250);let details=await page.locator('#details').innerText();result.cases.push({case:'inspector',details,hidden:await page.locator('#details').evaluate(e=>e.hidden)});console.log('INSPECTOR',details.slice(0,500));assert(!await page.locator('#details').evaluate(e=>e.hidden));assert(/Толгойт|Tolgoit/.test(details));
   await page.evaluate(()=>{let c=document.querySelector('#stations');c.checked=false;c.dispatchEvent(new Event('change'))});await page.waitForTimeout(350);let hidden=await state(page);result.cases.push({case:'disable-stations',...hidden});assert.equal(hidden.projected.length,0);assert.equal(hidden.raw.length,0);assert.equal(hidden.source,false);
   await page.evaluate(()=>{let c=document.querySelector('#stations');c.checked=true;c.dispatchEvent(new Event('change'))});let restored=await settle(page,'tolgoit',true);result.cases.push({case:'restore-stations',...restored});
   // Language action via actual UI, not a direct candidate lifecycle call.
   await page.evaluate(()=>{let c=document.querySelector('#language');c.value='en';c.dispatchEvent(new Event('change'))});await page.waitForFunction(()=>document.body.dataset.mapReady==='true');let lang=await settle(page,'tolgoit',true);result.cases.push({case:'language-en',...lang});assert(lang.projected.some(x=>x.properties.name==='Tolgoit'||x.properties.name?.includes('Tolgoit')));
   await page.evaluate(()=>window.__atlasFixtureMap.jumpTo({zoom:11.8}));await page.waitForTimeout(500);let low=await state(page);result.cases.push({case:'low-zoom',...low});assert.equal(low.source,false);
   await page.evaluate(()=>window.__atlasFixtureMap.jumpTo({zoom:17.3}));let again=await settle(page,'tolgoit',true);result.cases.push({case:'return',...again});assert(again.markers[0].error<.5);
   await page.evaluate(s=>window.__atlasFixtureMap.jumpTo({center:s.anchor,zoom:15.2}),source.stations.sukh);
   const sukh=await settle(page,'sukh',true);result.cases.push({case:'sukh-parent',...sukh});
   failDestination=true;
   await page.evaluate(()=>window.__atlasFixtureMap.jumpTo({zoom:16.2}));await page.waitForTimeout(1800);
   let failed=await state(page,'sukh');result.cases.push({case:'sukh-child-failed',...failed});console.log('CHILD-FAIL',JSON.stringify(failed));assert(failed.raw.length>0,'raw fallback remains visible on destination failure');assert.equal(failed.projected.length,0);assert.equal(failed.markers.length,1);
   failDestination=false;

  }
  await page.screenshot({path:scope+'.png'});const png=await page.locator('canvas.maplibregl-canvas').screenshot({path:scope+'-canvas.png'});result.cases.push({case:scope+'-pixelDigest',sha256:sha(png)});await page.close();
 }
 // Full-app Canvas default/candidate control: actual decoded source, hit test and paint.
 await context.addInitScript(()=>localStorage.setItem('atlas_disable_webgl','1'));
 for(const scope of ['default','candidate']){
  const flat=await context.newPage();flat.on('pageerror',e=>appErrors.push({scope:'canvas',error:String(e)}));
  const canvasRequests=[];flat.on('request',req=>canvasRequests.push(req.url()));
  const s=source.stations.tolgoit;
  await flat.goto(origin+scope+'/?background=plain&stations=1&names=1&relief=0&transport=0&destinations=0&constraints=0&detail=0#17.3/'+s.anchor[1]+'/'+s.anchor[0]);
  await flat.waitForFunction(s=>{const f=window.__atlasFixtureFlat;return f?.readSourcePoints('stations',['standard_railway_text_stations']).features.some(x=>x.properties.id===s.provider.id)},s,{timeout:25000});
  await flat.waitForTimeout(850);
  const flatInfo=await flat.evaluate(s=>{
   const f=window.__atlasFixtureFlat,read=f.readSourcePoints('stations',['standard_railway_text_stations']);
   const points=read.features.filter(x=>x.properties.id===s.provider.id);
   const hit=f.inspectionAt(s.source).filter(x=>x.properties?.id===s.provider.id).map(x=>({layer:x.layer.id,point:x.geometry.coordinates}));
   return {native:!!window.__atlasFixtureMap,state:read.state,points,hit,canvas:!!document.querySelector('canvas.atlas-flat-preview'),events:window.__projEvents,bodyStatus:document.querySelector('#map-status')?.textContent};
  },s);
  const png=await flat.locator('canvas.atlas-flat-preview').screenshot({path:'canvas-'+scope+'.png'});
  result.cases.push({case:'canvas-'+scope,...flatInfo,sha256:sha(png),requests:canvasRequests});console.log('CANVAS',scope,JSON.stringify(flatInfo));
  assert(flatInfo.canvas&&!flatInfo.native&&flatInfo.events.length===0&&flatInfo.points.length===1);
  assert(flatInfo.hit.some(x=>x.layer==='station-stations-dots'));
  assert(!canvasRequests.some(x=>x.includes('station-projection-app.js')||x.includes('atlas.16-station-ownership.js')||x.includes('/data/station-projections/')));
  await flat.close();
 }
 assert.equal(result.cases.find(x=>x.case==='canvas-default').sha256,result.cases.find(x=>x.case==='canvas-candidate').sha256);
 const rawDefault=allNetwork.filter(x=>x.scope==='default');assert(!rawDefault.some(x=>x.url.includes('station-projection-app.js')||x.url.includes('atlas.16-station-ownership.js')||x.url.includes('/data/station-projections/')));
 assert.equal(appErrors.length,0);
}catch(e){error=String(e.stack??e);console.error(error)}
finally{result.error=error;result.network=allNetwork;await writeFile('full-app-results-0940.json',JSON.stringify(result,null,2));await browser.close();server.close()}
if(error)process.exitCode=1;
