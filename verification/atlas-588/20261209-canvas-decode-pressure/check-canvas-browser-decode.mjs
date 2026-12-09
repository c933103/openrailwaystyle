import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
const budget=Number(process.env.CANVAS_TEST_BUDGET??'65536');
if(![65536,131072].includes(budget))throw Error('invalid diagnostic budget');
const instrumented=await build({entryPoints:['styles/flat-browser.mjs'],bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'eof',write:false,plugins:[{name:'test-only-decode-counter',setup(b){
 b.onLoad({filter:/flat-vector[.]mjs$/},async result=>{
   const s=await readFile(result.path,'utf8');
   const needle='const decode = () => Array.from({length: layer.length}, (_, index) => {';
   if(s.split(needle).length!==2)throw Error('cache probe seam mismatch');
   return {contents:s.replace('maxUnits = 65536','maxUnits = '+budget)
     .replace(needle,'const decode = () => Array.from({length: layer.length}, (_, index) => { if(name==="railway_line_high")globalThis.__decodeCounter=(globalThis.__decodeCounter??0)+1;'),loader:'js'};
 });
}}]});
const candidate=Buffer.from(instrumented.outputFiles[0].contents);

import geojsonvt from 'geojson-vt';
import {chromium} from 'playwright';
import {BROWSER_ARGS,launchBrowser} from '../../../scripts/browser.mjs';
import {createPreviewServer} from '../../../scripts/serve.mjs';
import {installEmptyMapProviders} from '../../../scripts/browser-renderer-fixture.mjs';
import {ormVectorFixture} from '../../../scripts/orm-vector-fixture.mjs';

const server=createPreviewServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port+'/';
const origin=[.00275,-.00275];
const feature=(type,coordinates,properties)=>({type:'Feature',geometry:{type,coordinates},properties});
const tile=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:20,extent:4096,buffer:64});
const dense=process.env.ATLAS_FIXTURE_DENSITY==='dense';
function supportRail(){
 if(!dense)return [];
 let out=[];
 for(let tx=32767;tx<=32770;tx++)for(let r=0;r<36;r++)for(let c=0;c<36;c++){
  const x=(tx-32768)*360/65536+.0001+c*.000145, y=origin[1]+(r<18?r-20:r-16)*.00019;
  const points=Array.from({length:10},(_,i)=>[x+i*.000014,y+.000023*Math.sin((i+r*17+c)%13)]);
  out.push(feature('LineString',points,{osm_id:10000+(tx-32767)*2000+r*36+c,feature:'rail',railway:'rail',state:'present',usage:'main',ref:'Probe'+r+'-'+c}));
 }
 return out;
}
const vector={
 railway_line_high:tile([...supportRail(),feature('LineString',[[.0022,origin[1]],[.0033,origin[1]]],{osm_id:487,feature:'rail',railway:'rail',state:'present',usage:'main'}),
 feature('LineString',[[.0114,origin[1]],[.0119,origin[1]]],{osm_id:488,feature:'rail',railway:'rail',state:'present',usage:'main'})]),
 standard_railway_text_stations:tile([feature('Point',origin,{osm_id:542,feature:'station',railway:'station',state:'present',station:'train',station_size:'large',name:'MotionStop'})])
};
const mapURL=base+'?background=plain&mode=infrastructure&language=en&relief=0&trackCounts=0&detail=0&stations=0&names=0&transport=0&destinations=0&constraints=0#16/'+origin[1]+'/'+origin[0];
const providerTile=path=>/\/\d+\/\d+\/\d+$/.test(path);
const encoded=new Map(); const fixtures=new Map();let contextId=0;
const preview=server.listeners('request')[0];
server.removeAllListeners('request');
server.on('request',(req,res)=>{
 const path=new URL(req.url,base).pathname;
 if(path==='/vendor/flat-browser.js')return res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store'}).end(candidate);
 const found=/^\/wire\/(\d+)(\/.*)$/.exec(req.url);
 if(!found)return preview(req,res);
 const fixture=fixtures.get(found[1]);
 if(!fixture||req.method!=='GET')return res.writeHead(404).end();
 return fixture(found[2],res);
});
const signal=path=>path.startsWith('/railway_signals/');
const rail=path=>path.startsWith('/railway_line_high,');
const primary=path=>providerTile(path)&&(signal(path)||rail(path));
const waitUntil=async(fn,hint,timeout=7000)=>{
 const start=performance.now();
 while(!fn()){ if(performance.now()-start>timeout)throw new Error(hint);await new Promise(r=>setTimeout(r,25));}
};
const intercepted=process.env.INTERCEPTED==='1';
const options={headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,
  args:[...BROWSER_ARGS,'--no-zygote','--single-process','--in-process-gpu']};
const browser=await (intercepted?launchBrowser:chromium.launch.bind(chromium))(options);
const sha=async path=>createHash('sha256').update(await readFile(path)).digest('hex');
const hashes=Object.fromEntries(await Promise.all(['app.mjs','world.style.json','vendor/maplibre-gl-5.24.0-atlas.7.js','vendor/tile-labels.js','vendor/flat-browser.js'].map(async p=>[p,await sha('styles/'+p)])));
const results=[];
async function open(renderer,viewport,holds=[]) {
 const ctx=await browser.newContext({viewport,deviceScaleFactor:1,reducedMotion:'reduce',serviceWorkers:'block'});
 const events=[],errors=[],release={}, unexpected=[]; let phase='start';
 const opened=performance.now(), record=event=>events.push({...event,ms:+(performance.now()-opened).toFixed(2)});
 const id=String(++contextId), wire='/wire/'+id;
 await installEmptyMapProviders(ctx,base);
 if(!intercepted){
   const exactOrigin=new URL(base).origin;
   // This independent test context may use native HTTP ONLY for the one
   // bound preview+fixture origin. Other reads go to fixture response mocks.
   await ctx.route('**/*',route=>new URL(route.request().url()).origin===exactOrigin &&
     new URL(route.request().url()).pathname.startsWith(wire+'/') ? route.continue() : route.fallback());
   await ctx.routeWebSocket('**/*',ws=>{unexpected.push('websocket');ws.close();});
 }
 await ctx.route('https://openrailwaymap.app/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(providerTile(path)){unexpected.push(path);return route.abort('blockedbyclient');}
   return route.fulfill({status:404,body:''});
 });
 fixtures.set(id,(path,res)=>{
   const trace=primary(path);
   if(trace)record({action:'start',path,phase});
   res.on('close',()=>{if(trace&&!res.writableEnded)record({action:'closed',path,phase});});
   const respond=()=>{
     if(res.destroyed)return;
     if(!encoded.has(path))encoded.set(path,ormVectorFixture(path,vector,undefined,{emptyLayers:true}));
     const v=encoded.get(path);
     if(trace)record({action:'respond',path,phase,bytes:v?.body.length??0});
     res.writeHead(v?200:404,{'Content-Type':v?.contentType??'text/plain','Cache-Control':'no-store'}).end(v?.body);
   };
   if(holds.includes(path)&&phase==='away'){
      if(release[path])throw Error('Unexpected duplicate held transport: '+path);
      record({action:'held',path,phase});release[path]=respond;
   }else if(phase==='start'&&rail(path))setTimeout(respond,350);
   else respond();
 });
 await ctx.addInitScript(({renderer,wire})=>{
  // Redirect the test's provider URL at the Fetch boundary only. Keep the
  // original request signal and options, let Chromium own the local socket.
  const real=window.fetch;
  window.fetch=(url,options)=>{
   const dest=new URL(typeof url==='string'||url instanceof URL?String(url):url?.url??location.href,location.href);
   if(dest.origin==='https://openrailwaymap.app'&&/\/\d+\/\d+\/\d+(?:\.pbf)?$/.test(dest.pathname)){
      if(url instanceof Request)throw Error('Unexpected Request-object provider call');
      return real.call(window,location.origin+wire+dest.pathname+dest.search,{...options,redirect:'error'});
   }
   return real.call(window,url,options);
  };
  window.__motionRaf={start:[],away:[],return:[]};window.__motionDraw={start:[],away:[],return:[]};
  window.__motionPhase='start';window.__decodeCounter=0;window.__decodeFrames=[];
  const tick=t=>{window.__motionRaf[window.__motionPhase]?.push(t);requestAnimationFrame(tick);};
  requestAnimationFrame(tick);
  localStorage.setItem('atlas_disable_webgl',renderer==='canvas'?'1':'0');
  if(renderer!=='canvas')return;
  const p=CanvasRenderingContext2D.prototype, stroke=p.stroke, clear=p.clearRect;
  window.__atlasFrameRail=0;window.__atlasFrameTimes=[];
  p.clearRect=function(...args){if(this.canvas.matches('canvas.atlas-flat-preview')){window.__decodeFrames.push({phase:window.__motionPhase, decodes:window.__decodeCounter, at:performance.now()}); window.__decodeCounter=0;window.__atlasFrameRail=0;window.__motionDraw[window.__motionPhase]?.push(performance.now());if(window.__atlasRecord)window.__atlasFrameTimes.push(performance.now());}return clear.apply(this,args);};
  p.stroke=function(...args){if(this.canvas.matches('canvas.atlas-flat-preview')&&this.strokeStyle==='#2356b6')window.__atlasFrameRail++;return stroke.apply(this,args);};
 },{renderer,wire});
 const page=await ctx.newPage();
 for(const [event,action] of [['requestfailed','failed'],['requestfinished','finished']])page.on(event,r=>{
  const u=new URL(r.url());
  if(u.origin===new URL(base).origin&&u.pathname.startsWith(wire)&&primary(u.pathname.slice(wire.length)))events.push({action,path:u.pathname.slice(wire.length),phase,cause:r.failure()?.errorText});
 });
 page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE',e.message)});
 page.on('response',r=>{if(r.status()>=400) console.error('HTTP',r.status(),new URL(r.url()).pathname);});
 page.on('console',m=>{if(m.type()==='error')console.error('CONSOLE',m.text().slice(0,400));});
 await page.goto(mapURL,{waitUntil:'domcontentloaded'});
 const selector=renderer==='canvas'?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas';
 const pane=page.locator(selector);
 await pane.waitFor({timeout:12000});
 if(renderer==='webgl')await page.evaluate(async()=>{
  window.fixtureMap=(await import(document.querySelector('script[type="module"]').src)).map;
  window.__atlasFrameTimes=[];
  window.fixtureMap.on('render',()=>{window.__motionDraw[window.__motionPhase]?.push(performance.now());if(window.__atlasRecord)window.__atlasFrameTimes.push(performance.now());});
 });
 return {ctx,page,events,errors,release,unexpected,changePhase:async v=>{phase=v;await page.evaluate(v=>{window.__motionPhase=v;},v);}};
}

const renderer=process.env.ATLAS_PAN_RENDERER??'webgl', viewport={width:1024,height:720};
const startCenter=async f=>f.page.evaluate(()=>window.fixtureMap?window.fixtureMap.getCenter().toArray():document.querySelector('#map').dataset.flatCenter.split(',').map(Number));
async function drag(f,phase,x1,x2){
 await f.changePhase(phase);
 console.error('HIT',phase,JSON.stringify(await f.page.evaluate(([a,b])=>[a,b].map(x=>{const e=document.elementFromPoint(x,360);return [x,e?.tagName,String(e?.className),e?.id]}),[x1,x2])));
 await f.page.mouse.move(x1,360);
 await f.page.mouse.down();
 await f.page.mouse.move(x2,360,{steps:14});
 await f.page.waitForTimeout(220);
 await f.page.mouse.up();
 await f.page.waitForTimeout(320);
 return startCenter(f);
}
const rapid=process.env.ATLAS_PAN_RAPID==='1';
async function drive(f,waitingFor){
 if(!rapid){
   const away=await drag(f,'away',450,910);
   if(waitingFor)await waitingFor();
   return [away,await drag(f,'return',900,80)];
 }
 await f.changePhase('away');
 await f.page.mouse.move(450,360);
 await f.page.mouse.down();
 await f.page.mouse.move(910,360,{steps:10});
 const away=await startCenter(f);
 if(waitingFor)await waitingFor();
 await f.changePhase('return');
 await f.page.mouse.move(90,360,{steps:10});
 await f.page.waitForTimeout(240);
 await f.page.mouse.up();
 await f.page.waitForTimeout(240);
 return [away,await startCenter(f)];
}
const tileX=p=>+p.split('/').at(-2);
const coords={};
const trace=[];
try{
 // Establish exact wire paths without holding responses. The real input
 // sequences, viewport and bytes are identical in the held trial that follows.
 const control=await open(renderer,viewport);
 await waitUntil(()=>control.events.some(e=>e.action==='finished'&&rail(e.path)),'missing seed rail');
 await control.page.waitForTimeout(320);
 coords.start=await startCenter(control);
 [coords.controlAway,coords.controlReturn]=await drive(control,()=>waitUntil(()=>control.events.some(e=>e.phase==='away'&&e.action==='start'&&rail(e.path)&&tileX(e.path)===32766),'control never demanded the west tile'));
 await waitUntil(()=>control.events.some(e=>e.phase==='return'&&e.action==='respond'&&rail(e.path)&&tileX(e.path)===32770),'control never entered expected new east rail tile');
 console.error('PANCONTROL',JSON.stringify({coords,start:control.events.filter(e=>e.action==='start'&&rail(e.path)).map(e=>[e.phase,e.path])}));
 const awayPaths=control.events.filter(e=>e.phase==='away'&&e.action==='start'&&rail(e.path)&&tileX(e.path)===32766);
 assert.ok(awayPaths.length&&coords.controlAway[0]<0&&coords.controlReturn[0]>.00549,'real pan needs the westward old and eastward new tiles');
 const hold=awayPaths.find(e=>e.path.endsWith('/32768'))?.path??awayPaths[0].path;
 await control.page.close();
 const trial=await open(renderer,viewport,[hold]);
 await waitUntil(()=>trial.events.some(e=>e.action==='finished'&&rail(e.path)),'missing held trial seed rails');
 const cold=await trial.page.waitForFunction(()=>{
    if(window.fixtureMap)return window.fixtureMap.queryRenderedFeatures({layers:['infrastructure-tracks']})
      .some(f=>Number(f.properties.osm_id)===487)?{at:performance.now(),feature:487}:null;
    const pane=document.querySelector('canvas.atlas-flat-preview');
    const data=pane.getContext('2d').getImageData(Math.round(pane.width/2)-10,Math.round(pane.height/2)-6,20,12).data;
    let blue=0;
    for(let i=0;i<data.length;i+=4)if(data[i]<80&&data[i+1]>65&&data[i+1]<120&&data[i+2]>130&&data[i+2]<213&&data[i+3]>128)blue++;
    return blue>8?{at:performance.now(),blue}:null;
 },null,{timeout:6000}).then(h=>h.jsonValue());
 await trial.page.waitForTimeout(320);
 [coords.trialAway,coords.trialReturn]=await drive(trial,()=>waitUntil(()=>trial.events.some(e=>e.action==='held'&&e.path===hold),'westward obsolete path never held'));
 const reached=data=>data.some(e=>e.phase==='return'&&e.action==='finished'&&rail(e.path)&&tileX(e.path)===32770);
 await waitUntil(()=>reached(trial.events),'unseen east path did not finish before releasing held west path');
 const fresh=trial.events.filter(e=>e.phase==='return'&&e.action==='respond'&&rail(e.path)&&tileX(e.path)===32770&&e.bytes>50);
 assert.ok(fresh.length,'fresh east tile must contain real fixture rail geometry');
 if(!intercepted)await waitUntil(()=>trial.events.some(e=>e.action==='closed'&&e.path===hold),'obsolete westward socket stayed open');
 const final=await trial.page.waitForFunction(()=>{
    if(window.fixtureMap){
      const m=window.fixtureMap;
      return m.queryRenderedFeatures({layers:['infrastructure-tracks']}).find(f=>Number(f.properties.osm_id)===488)?.properties;
    }
    const mount=document.querySelector('#map');
    const camera=+mount.dataset.flatCenter.split(',')[0];
    const c=mount.querySelector('canvas.atlas-flat-preview');
    const x=Math.round(c.width/2+(.01165-camera)*512*65536/360);
    if(x<14||x>c.width-14)return null;
    const a=c.getContext('2d').getImageData(x-10,Math.round(c.height/2)-10,20,20).data;
    let blue=0;
    for(let i=0;i<a.length;i+=4)if(a[i]<80&&a[i+1]>65&&a[i+1]<120&&a[i+2]>130&&a[i+2]<213&&a[i+3]>128)blue++;
    return blue>8?{blue,x}:null;
 },null,{timeout:6000}).then(h=>h.jsonValue());
 const cadence=await trial.page.evaluate(()=>({raf:window.__motionRaf,render:window.__motionDraw,decode:window.__decodeFrames}));
 const out={budget,bundle:createHash('sha256').update(candidate).digest('hex'),dense, cadence, cold, transport:intercepted?'proxy':'native',renderer,rapid,coords,hold,final,fresh,
   wireClosed:trial.events.some(e=>e.action==='closed'&&e.path===hold),
   cancelled:trial.events.some(e=>e.action==='failed'&&e.path===hold&&e.cause==='net::ERR_ABORTED'),
   sentObsoleteBeforeRelease:trial.events.some(e=>e.action==='respond'&&e.path===hold),
   control:control.events,trial:trial.events,pageErrors:trial.errors,unexpected:trial.unexpected,hashes};
 assert.equal(out.wireClosed,!intercepted);
 assert.equal(out.cancelled,true);
 assert.equal(out.sentObsoleteBeforeRelease,false);
 assert.deepEqual(trial.errors,[]); assert.deepEqual(trial.unexpected,[]);
 assert.ok(Math.abs(coords.controlReturn[0]-coords.trialReturn[0])<.000005,'matched exact return camera');
 trial.release[hold]();
 console.log(JSON.stringify(out));
 await writeFile(process.env.ATLAS_RECEIPT??'pan-receipt.json',JSON.stringify(out,null,2)+String.fromCharCode(10));
 await trial.page.close();
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
