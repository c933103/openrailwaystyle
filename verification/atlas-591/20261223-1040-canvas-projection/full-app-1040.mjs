import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join,extname} from 'node:path';
import {chromium,firefox} from '/opt/codex/cua_node/lib/node_modules/playwright/index.mjs';
import {installEmptyMapProviders,emptyReferenceFixture} from '/tmp/atlas-browser0840/repo/scripts/checks/browser-renderer-fixture.mjs';
import {createHash} from 'node:crypto';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
const source=JSON.parse(await readFile('fixture-cross-data.json','utf8')),receipt=JSON.parse(await readFile('fixture-cross-receipt.json','utf8'));
const P='standard_railway_text_stations';
const prior='/workspace/scratch/bbca2890f602/atlas-0440-handoff/mongolia-site';
const glyphs='/workspace/scratch/bbca2890f602/atlas-0540-webgl-join/glyphs';
const provider=geojsonvt({type:'FeatureCollection',features:Object.values(source.stations).flatMap(s=>[{type:'Feature',properties:{...s.provider,osm_version:s.version},geometry:{type:'Point',coordinates:s.source}},{type:'Feature',properties:{...s.provider,id:'way-9999'+s.id+'-train-station',name:'Independent station',feature:'station'},geometry:{type:'Point',coordinates:[s.source[0]+.00040,s.source[1]+.00040]}}])},{maxZoom:18,indexMaxZoom:10,indexMaxPoints:0,tolerance:0,extent:4096,buffer:64});
const variantProvider={};
for(const variant of ['long','reverse','traditional']){
 const stations=structuredClone(source.stations),t=stations.tolgoit.provider,mon=t['name:mn-Mong'];
 if(variant==='long'){t.name='Толгойт уулын буудал '+mon;t['name:mn']=t['name:mn-Cyrl']='Толгойт уулын буудал'}
 if(variant==='reverse')t.name=mon+' Толгойт';
 if(variant==='traditional'){t.name=mon;delete t['name:mn'];delete t['name:mn-Cyrl'];}
 variantProvider[variant]=geojsonvt({type:'FeatureCollection',features:Object.values(stations).flatMap(s=>[{type:'Feature',properties:{...s.provider,osm_version:s.version},geometry:{type:'Point',coordinates:s.source}},{type:'Feature',properties:{...s.provider,id:'way-9999'+s.id+'-train-station',name:'Independent station',feature:'station'},geometry:{type:'Point',coordinates:[s.source[0]+.00040,s.source[1]+.00040]}}])},{maxZoom:18,indexMaxZoom:10,indexMaxPoints:0,tolerance:0,extent:4096,buffer:64});
}
const rail=geojsonvt({type:'FeatureCollection',features:source.rails},{maxZoom:18,indexMaxZoom:10,indexMaxPoints:0,tolerance:0,extent:4096,buffer:64});
const payload=(idx,layer,z,x,y)=>{let t=idx.getTile(z,x,y);return t?Buffer.from(vtpbf.fromGeojsonVt({[layer]:t},{version:2,extent:4096})):Buffer.alloc(0)};
const sha=b=>createHash('sha256').update(b).digest('hex');
const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.geojson':'application/geo+json','.webmanifest':'application/manifest+json','.png':'image/png','.woff2':'font/woff2','.svg':'image/svg+xml'};
let trace=[],outside=[],failDestination=false,appErrors=[];
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost'),[,scope,...parts]=url.pathname.split('/'),p=parts.join('/')||'index.html';
 if(!['base','candidate','default','broken','long','reverse','traditional'].includes(scope)||p.includes('..'))return res.writeHead(404).end();
 const send=(b,type)=>res.writeHead(200,{'content-type':type,'content-length':b.length,'cache-control':'no-store'}).end(b);
 if(p==='fonts/world-v1/index.json')return send(Buffer.from(JSON.stringify({families:{mongolian:{400:[24],700:[24]}}})),'application/json');
 if(/^fonts\/world-v1\/mongolian-(400|700)-018\.woff2$/.test(p))return send(await readFile('../atlas-0440-handoff/mongolian.woff2'),'font/woff2');
 if(p==='station-projection-deployment.mjs' && ['candidate','broken','long','reverse','traditional'].includes(scope)){
  const binding={fixture:true,receipt:structuredClone(receipt.receipt),canonicalBinding:receipt.binding};if(scope==='broken')binding.receipt.manifestSHA256='0'.repeat(64);
  return send(Buffer.from('export const stationProjectionBinding='+JSON.stringify(binding)+';'),'text/javascript');
 }
 if(p.startsWith('data/station-projections/')){
  try{const b=await readFile(join(prior,p));trace.push({scope,path:p,bytes:b.length,sha:sha(b)});return send(b,types[extname(p)]||'application/octet-stream')}catch{return res.writeHead(404).end()}
 }
 if(p.startsWith('data/')){let r=emptyReferenceFixture('/'+p);if(r)return send(r.json?Buffer.from(JSON.stringify(r.json)):r.body,r.contentType||'application/json');if(p.endsWith('/index.json'))return send(Buffer.from(JSON.stringify({tiles:[],bundles:[],zoom:3})),'application/json');return res.writeHead(404).end()}
 try {
  let target=join('site',p);
  if(scope==='base')target=join('../atlas-0940-ownership/site',p);
  if(p==='major-stations.geojson')return send(Buffer.from('{"type":"FeatureCollection","features":[]}'),'application/geo+json');
  let b=await readFile(target);
  if(p==='index.html'&&['candidate','broken','long','reverse','traditional'].includes(scope))b=Buffer.from(b.toString().replace('<html ','<html data-station-projection="qualified" '));
  // Test-only instrumentation of the actual constructor; align every arm.
  if(p==='app.mjs'&&['base','default'].includes(scope))b=Buffer.from(b.toString().replace('map._atlasRetainTileRead = labelProtocols.retainTileRead;','map._atlasRetainTileRead = labelProtocols.retainTileRead;window.__atlasFixtureMap=map;'));
  if(p==='app.mjs')b=Buffer.from(b.toString().replace('flatSourceContext=flat;','flatSourceContext=flat;window.__atlasFixtureFlat=flat;'));
  return send(b,types[extname(p)]||'application/octet-stream');
 }catch{return res.writeHead(404).end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port+'/';
const engine=process.env.ENGINE||'chromium',prefix=engine+'-';
const browser=engine==='firefox'?await firefox.launch({executablePath:resolve('../atlas-firefox-test/browsers/firefox-1497/firefox/firefox'),headless:true,timeout:35000,firefoxUserPrefs:{'webgl.disabled':true}}):await chromium.launch({executablePath:resolve('../atlas-0240-projection/cft/chrome-headless-shell-linux64/chrome-headless-shell'),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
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
      let scope;try{scope=new URL(route.request().frame().page().url()).pathname.split('/')[1]}catch{}b=payload(variantProvider[scope]??provider,P,+z,+x,+y);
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
await context.addInitScript(()=>{
 localStorage.setItem('atlas_disable_webgl','1');
 const proto=CanvasRenderingContext2D.prototype, oldClear=proto.clearRect, oldFill=proto.fillText;
 window.__canvasInk=[];
 proto.clearRect=function(...a){if(this.canvas.classList.contains('atlas-flat-preview'))window.__canvasInk=[];return oldClear.apply(this,a)};
 proto.fillText=function(t,x,y,...a){
  if(this.canvas.classList.contains('atlas-flat-preview') && /[\u0400-\u04ff\u1800-\u18af]/u.test(t)){
   const m=this.getTransform(), p=m.transformPoint(new DOMPoint(x,y)), metrics=this.measureText(t);
   const corners=[[-metrics.actualBoundingBoxLeft,-metrics.actualBoundingBoxAscent],[metrics.actualBoundingBoxRight,-metrics.actualBoundingBoxAscent],[metrics.actualBoundingBoxRight,metrics.actualBoundingBoxDescent],[-metrics.actualBoundingBoxLeft,metrics.actualBoundingBoxDescent]].map(([dx,dy])=>{let q=m.transformPoint(new DOMPoint(x+dx,y+dy));return [q.x,q.y]});
   window.__canvasInk.push({text:t,x:p.x,y:p.y,rotated:Math.abs(m.b)>0.5,corners,font:this.font});
  }
  return oldFill.call(this,t,x,y,...a);
 };
});
const result={browser:browser.version(),cases:[],trace,appErrors};

async function state(page,target){
 return page.evaluate(s=>{
  const flat=window.__atlasFixtureFlat;if(!flat)return null;
  const raw=flat.readSourcePoints('stations',['standard_railway_text_stations']);
  const points=raw.features.filter(r=>r.properties.id===s.provider.id);
  const project=p=>flat.platformProjection.project(p);
  const marker=points.map(x=>({point:x.geometry.coordinates,screen:project(x.geometry.coordinates),prop:x.properties,error:Math.hypot(project(x.geometry.coordinates).x-project(s.anchor).x,project(x.geometry.coordinates).y-project(s.anchor).y)}));
  const hits=p=>flat.inspectionAt(p).filter(x=>x.properties?.id===s.provider.id).map(x=>({layer:x.layer.id,point:x.geometry.coordinates,properties:x.properties}));
  const ink=window.__canvasInk.filter(x=>/Толгойт|Таван шар|ᠲᠣᠯᠤᠭᠠᠢ|ᠲᠠᠪᠤᠨ|Сүхбаатар|ᠲᠠ/u.test(x.text));
  return {state:raw.state,marker,sourceScreen:project(s.source),anchorScreen:project(s.anchor),anchorHits:hits(s.anchor),sourceHits:hits(s.source),ink,events:window.__projEvents.slice(-40),zoom:flat.getZoom(),status:document.querySelector('#map-status').textContent,native:!!window.__atlasFixtureMap};
 },source.stations[target]);
}
async function open(scope,target,zoom){
 const p=await context.newPage();p.on('pageerror',e=>appErrors.push({scope,error:String(e.stack??e)}));
 const s=source.stations[target];await p.goto(origin+scope+'/?language=local&background=plain&stations=1&names=1&relief=0&transport=0&destinations=0&constraints=0&detail=0#'+zoom+'/'+s.anchor[1]+'/'+s.anchor[0]);
 await p.waitForFunction(()=>window.__atlasFixtureFlat,null,{timeout:30000});return p;
}
async function settle(p,target,projected,timeout=20000){
 const t=Date.now();let s;
 do{
  s=await state(p,target);
  if(s?.marker.length===1 && Boolean(s.marker[0].prop.atlas_join_generation)===projected && s.state==='ready'){
   await p.waitForTimeout(500);s=await state(p,target);if(s.marker.length===1&&Boolean(s.marker[0].prop.atlas_join_generation)===projected)return s;
  }
  await p.waitForTimeout(180)
 }while(Date.now()-t<timeout);
 throw Error('settle failure '+JSON.stringify(s));
}
async function save(p,label,s){
 const png=await p.locator('canvas.atlas-flat-preview').screenshot({path:prefix+label+'.png'});
 result.cases.push({case:label,...s,sha:sha(png)});console.log('CASE',label,JSON.stringify({state:s.state,marker:s.marker.length,error:s.marker[0]?.error,id:s.marker[0]?.prop.id,projected:!!s.marker[0]?.prop.atlas_join_generation,anchorHits:s.anchorHits.map(x=>x.layer),sourceHits:s.sourceHits.map(x=>x.layer),ink:s.ink,events:s.events.slice(-4),sha:sha(png)}));
}
let failure;
try{
 for(const scope of ['base','default','broken','candidate']){
  const p=await open(scope,'tolgoit',17.3);
  if(scope==='broken')await p.waitForFunction(()=>window.__projEvents.some(e=>e.reason==='canvas-hold'),null,{timeout:20000});
  let s=await settle(p,'tolgoit',scope==='candidate');await p.waitForFunction(()=>window.__canvasInk.some(x=>x.rotated&&/ᠲᠣᠯᠤᠭᠠᠢ/u.test(x.text)),null,{timeout:15000});s=await state(p,'tolgoit');await save(p,scope+'-tolgoit',s);
  assert(!s.native);assert.equal(s.marker.length,1);
  if(scope==='candidate'){
   assert(s.marker[0].error<.2);
   assert(s.anchorHits.some(h=>h.layer==='station-stations-dots'&&h.properties.atlas_join_source_lon===source.stations.tolgoit.source[0]));
   assert(s.ink.some(x=>x.rotated&&/ᠲᠣᠯᠤᠭᠠᠢ/u.test(x.text)));
   assert(s.ink.some(x=>!x.rotated&&/Толгойт/u.test(x.text)));
   const box=await p.locator('canvas.atlas-flat-preview').boundingBox();await p.mouse.click(box.x+s.anchorScreen.x,box.y+s.anchorScreen.y);
   await p.waitForFunction(()=>!document.querySelector('#details').hidden,null,{timeout:10000});
   const details=await p.locator('#details').innerText();assert(/Толгойт|Tolgoit/u.test(details));result.cases.push({case:'actual-inspector',details});
   await p.locator('#details').evaluate(e=>{e.hidden=true});
   const prior=result.cases.find(x=>x.case==='default-tolgoit'),a=prior.marker[0].screen,b=s.marker[0].screen;
   for(const ink of prior.ink){const now=s.ink.find(x=>x.text===ink.text);assert(now);const e=Math.hypot(now.x-ink.x-(b.x-a.x),now.y-ink.y-(b.y-a.y));assert(e<.25,'label and marker must translate together: '+e)}
   await p.evaluate(s=>window.__atlasFixtureFlat.moveTo({center:[s.anchor[0]+.00005,s.anchor[1]+.00003],zoom:17.3}),source.stations.tolgoit);
   const pan=await settle(p,'tolgoit',true);await save(p,'candidate-pan',pan);
   for(const ink of s.ink){const next=pan.ink.find(x=>x.text===ink.text);assert(next);assert(Math.hypot(next.x-ink.x-(pan.marker[0].screen.x-s.marker[0].screen.x),next.y-ink.y-(pan.marker[0].screen.y-s.marker[0].screen.y))<.25)}
   await p.evaluate(s=>window.__atlasFixtureFlat.moveTo({center:s.anchor,zoom:12.8}),source.stations.tolgoit);
   const overview=await settle(p,'tolgoit',true);await save(p,'candidate-z12.8',overview);
   await p.evaluate(s=>window.__atlasFixtureFlat.moveTo({center:s.anchor,zoom:17.3}),source.stations.tolgoit);await settle(p,'tolgoit',true);
   await p.evaluate(()=>{let c=document.querySelector('#stations');c.checked=false;c.dispatchEvent(new Event('change'))});
   await p.waitForTimeout(250);let hide=await state(p,'tolgoit');assert.equal(hide.marker.length,0);result.cases.push({case:'hide-stations',...hide});
   await p.evaluate(()=>{let c=document.querySelector('#stations');c.checked=true;c.dispatchEvent(new Event('change'))});await settle(p,'tolgoit',true);
   await p.evaluate(()=>{let c=document.querySelector('#language');c.value='en';c.dispatchEvent(new Event('change'))});
   let en=await settle(p,'tolgoit',true);assert(en.marker[0].prop.atlas_name?.includes('Tolgoit'));await save(p,'candidate-en',en);
  }else assert(s.marker[0].error>40);
  await p.close();
 }
 assert.equal(result.cases.find(x=>x.case==='default-tolgoit').sha,result.cases.find(x=>x.case==='broken-tolgoit').sha);assert.notEqual(result.cases.find(x=>x.case==='base-tolgoit').sha,result.cases.find(x=>x.case==='default-tolgoit').sha);
 for(const variant of ['long','reverse','traditional']){
  const p=await open(variant,'tolgoit',17.3);await settle(p,'tolgoit',true);
  await p.waitForFunction(()=>window.__canvasInk.some(x=>x.rotated&&/ᠲᠣᠯᠤᠭᠠᠢ/u.test(x.text)),null,{timeout:15000});
  const st=await state(p,'tolgoit');await save(p,'candidate-'+variant,st);
  const base=result.cases.find(x=>x.case==='candidate-tolgoit');const v=st.ink.find(x=>x.rotated&&/ᠲᠣᠯᠤᠭᠠᠢ/u.test(x.text));const b=base.ink.find(x=>x.rotated&&x.text===v.text);
  assert(b&&Math.hypot(v.x-b.x,v.y-b.y)<.25,'Mongolian column shifted '+variant+' '+JSON.stringify({v,b}));
  assert(st.marker[0].prop.atlas_name);
  if(variant==='long')assert(st.marker[0].prop.atlas_name.includes('уулын буудал'));
  if(variant==='reverse')assert(st.marker[0].prop.atlas_name.startsWith('ᠲ'));
  if(variant==='traditional')assert(!/Толгойт/u.test(st.marker[0].prop.atlas_name));
  await p.close();
 }
 const t=await open('candidate','tavan',17.3);const tv=await settle(t,'tavan',true);assert(tv.marker[0].error<.2);await save(t,'candidate-tavan',tv);await t.close();
 const z=await open('candidate','sukh',15.2);const parent=await settle(z,'sukh',true);await save(z,'candidate-sukh-parent',parent);await z.close();
 failDestination=true;
 const failed=await open('candidate','sukh',16.2);
 await failed.waitForFunction(()=>window.__atlasFixtureFlat?.readSourcePoints('stations',['standard_railway_text_stations']).state==='failed',null,{timeout:20000});
 const held=await state(failed,'sukh');console.log('FAILED',JSON.stringify(held));result.cases.push({case:'candidate-sukh-failed',...held});assert(held.marker.every(x=>!x.prop.atlas_join_generation));
 failDestination=false;
 await failed.evaluate(()=>dispatchEvent(new Event('online')));
 const recover=await settle(failed,'sukh',true,25000);await save(failed,'candidate-sukh-recovered',recover);assert(recover.marker[0].error<.2);await failed.close();
 assert.equal(appErrors.length,0);
}catch(e){failure=String(e.stack??e);console.log(failure);process.exitCode=1;}
finally{await writeFile(prefix+'full-app-results-1040.json',JSON.stringify({...result,failure,outside,allNetwork},null,2));await browser.close();server.close();}
