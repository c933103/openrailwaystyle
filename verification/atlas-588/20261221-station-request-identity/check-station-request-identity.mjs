import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createServer as createSecure} from 'node:https';
import {connect} from 'node:net';
import {connect as tlsConnect} from 'node:tls';
import {readFile,mkdtemp,readdir,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import geojsonvt from 'geojson-vt';
import {firefox} from 'playwright';
import {createPreviewServer} from './serve.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {emptyReferenceFixture} from './browser-renderer-fixture.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const build=Object.fromEntries(await Promise.all(['index.html','app.mjs','sw.js','world.style.json','vendor/maplibre-gl-5.24.0-atlas.14.js'].map(async p=>[p,hash(await readFile('styles/'+p))])));
const point=[.00275,-.00275], point2=[.25,-.25];
const feature=(type,coordinates,properties)=>({type:'Feature',geometry:{type,coordinates},properties});
const tile=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:20,extent:4096,buffer:64});
const vector={
 railway_line_high:tile([point,point2].map(([x,y],i)=>feature('LineString',[[x-.00055,y],[x+.00055,y]],{osm_id:487+i,feature:'rail',railway:'rail',state:'present',usage:'main'}))),
 standard_railway_text_stations:tile([point,point2].map((p,i)=>feature('Point',p,{osm_id:542+i,feature:'station',railway:'station',state:'present',station:'train',station_size:'large',name:i?'UnseenStop':'VisitedStop'})))
};
const dir=await mkdtemp(join(tmpdir(),'atlas-native-rail-'));
const kp=join(dir,'key'),cp=join(dir,'cert');
execFileSync('openssl',['req','-x509','-nodes','-days','1','-newkey','rsa:2048','-keyout',kp,'-out',cp,'-subj','/CN=loopback atlas fixture','-addext','subjectAltName=DNS:openrailwaymap.app,IP:127.0.0.1'],{stdio:'ignore'});
const localized=process.env.ATLAS_DISTINCT_STATION_NAMES==='1';
const englishVector=localized?{...vector, standard_railway_text_stations:tile([point,point2].map((p,i)=>feature('Point',p,{osm_id:542+i,feature:'station',railway:'station',state:'present',station:'train',station_size:'large',name:i?'UnseenStop':'VisitedStop',localized_name:i?'EnglishUnseen':'EnglishVisited'})))}:vector;
const language=process.env.ATLAS_FIXTURE_LANGUAGE||'en';
const expectedName=localized&&language==='en'?'EnglishVisited':'VisitedStop';
const trace=[],sockets=new Set();
const clearHttp=process.env.ATLAS_CLEAR_HTTP_CACHE==='1';
let up=true, railDown=false, phase='boot';
const listen=server=>new Promise((ok,no)=>server.once('error',no).listen(0,'127.0.0.1',ok));
const bind=server=>{server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});return server;};
const key=await readFile(kp),cert=await readFile(cp);
const handle=createPreviewServer().listeners('request')[0];
const glyph=await readFile('tests/fixtures/browser-glyphs/0-255.pbf');
const originServer=bind(createSecure({key,cert},(req,res)=>{
 if(!up)return req.socket.destroy();
 const path=new URL(req.url,'https://localhost').pathname;
 trace.push({phase,scope:'atlas',path});
 const send=(code,type,body)=>res.writeHead(code,{'content-type':type,'cache-control':'no-store'}).end(body);
 if(path.startsWith('/data/')){
   const fixture=emptyReferenceFixture(path);
   if(fixture)return send(200,fixture.contentType||'application/json',fixture.body??JSON.stringify(fixture.json));
   return send(200,'application/json',JSON.stringify({tiles:[],features:[],countries:{}}));
 }
 handle(req,res);
}));
const provider=bind(createSecure({key,cert},(req,res)=>{
 if(!up)return req.socket.destroy();
 const host=req.headers.host, path=new URL(req.url,'https://localhost').pathname;
 const v=host==='openrailwaymap.app'&&ormVectorFixture(path,new URL(req.url,'https://localhost').searchParams.get('lang')==='en'?englishVector:vector,undefined,{emptyLayers:true});
 const headers={'access-control-allow-origin':'*','cache-control':'public, max-age=3600'};
 if(v) {
   const status=railDown?503:200;
   trace.push({phase,scope:'provider',path,search:new URL(req.url,'https://localhost').search,status,bytes:railDown?0:v.body.length});
   if(railDown)return res.writeHead(status,{...headers,'cache-control':'no-store'}).end();
   return res.writeHead(status,{...headers,'cache-control':headers['cache-control'],'content-type':v.contentType,'content-length':v.body.length}).end(v.body);
 }
 if(path.includes('/fonts/')||/\/\d+-\d+\.pbf$/.test(path)){
   const status=200;
   trace.push({phase,scope:'glyph',host,path,status});
   return res.writeHead(status,{...headers,'cache-control':headers['cache-control'],'content-type':'application/x-protobuf'}).end(glyph);
 }
 return res.writeHead(404,headers).end();
}));
const proxy=bind(createServer((req,res)=>res.writeHead(404).end()));
proxy.on('connect',(req,socket,head)=>{
 if(!up){socket.destroy();return;}
 // Every HTTPS connection goes to this local fixture. The requested host
 // is NOT resolved or connected, including for background Firefox traffic.
 const target=connect(provider.address().port,'127.0.0.1',()=>{
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if(head.length)target.write(head);
    target.pipe(socket).pipe(target);
 });
 target.on('error',()=>socket.destroy());
 socket.on('error',()=>target.destroy());
 socket.on('close',()=>target.destroy());
});
await Promise.all([listen(originServer),listen(provider),listen(proxy)]);
const origin='https://127.0.0.1:'+originServer.address().port;
const mapURL=(p=point)=>origin+'/?background=plain&mode=infrastructure&language='+language+'&relief=0&trackCounts=0&detail=0&stations=1&names=1&transport=0&destinations=0&constraints=0#16/'+p[1]+'/'+p[0];
console.error(JSON.stringify({build,origin}));
const waits={timeout:13000};
const results=[];

async function assertUnreachable(port,probe){
 const {received}=await new Promise((ok,no)=>{
   let received=0;
   const client=probe?connect(port,'127.0.0.1',()=>client.write(probe)):tlsConnect({port,host:'127.0.0.1',rejectUnauthorized:false},()=>client.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n'));
   const timer=setTimeout(()=>{client.destroy();no(Error('offline witness did not close'));},2000);
   client.on('data',b=>received+=b.length);
   client.on('error',()=>{});
   client.on('close',()=>{clearTimeout(timer);ok({received});});
 });
 assert.equal(received,0,'fixture must not serve bytes while disconnected');
}

try {
 for(const renderer of (process.env.ATLAS_RENDERERS||'canvas,webgl').split(',')){
   const profile=join(dir,renderer);
   const launch=()=>firefox.launchPersistentContext(profile,{
     headless:false,viewport:null,executablePath:process.env.FIREFOX_EXECUTABLE,ignoreHTTPSErrors:true,
     proxy:{server:'http://127.0.0.1:'+proxy.address().port,bypass:'127.0.0.1,localhost'},
     firefoxUserPrefs:{'webgl.force-enabled':renderer==='webgl','webgl.disabled':renderer==='canvas','browser.cache.disk.enable':true}
   });
   let ctx, page;
   const open=async()=>{
     ctx=await launch();
     await ctx.addInitScript(renderer=>{
       localStorage.setItem('atlas_disable_webgl',renderer==='canvas'?'1':'0');
       window.stationFetches=[];
       const nativeFetch=window.fetch;
       window.fetch=function(input,init) {
         const url=String(input?.url??input);
         if(url.startsWith('https://openrailwaymap.app/')&&url.includes('standard_railway_text_stations')){
           const entry={url,method:init?.method??'GET',stack:String(new Error().stack).split('\n').slice(1,14),aborted:false};
           window.stationFetches.push(entry);
           init?.signal?.addEventListener('abort',()=>entry.aborted=true,{once:true});
           return nativeFetch.apply(this,arguments).then(response=>{entry.status=response.status;return response;});
         }
         return nativeFetch.apply(this,arguments);
       };
       if(renderer!=='canvas')return;
       const p=CanvasRenderingContext2D.prototype, stroke=p.stroke, clear=p.clearRect, text=p.fillText;
       window.witness={rail:0,names:[]};
       p.clearRect=function(...args){if(this.canvas.matches('canvas.atlas-flat-preview'))window.witness={rail:0,names:[]};return clear.apply(this,args);};
       p.stroke=function(...args){if(this.canvas.matches('canvas.atlas-flat-preview')&&this.strokeStyle==='#2356b6')window.witness.rail++;return stroke.apply(this,args);};
       p.fillText=function(label,...args){if(this.canvas.matches('canvas.atlas-flat-preview')&&/VisitedStop|UnseenStop|EnglishVisited|EnglishUnseen/.test(label))window.witness.names.push(label);return text.apply(this,[label,...args]);};
     },renderer);
     page=await ctx.newPage();
   };
   const read=p=>p.evaluate(()=>{
     const map=window.fixtureMap, canvas=document.querySelector('canvas.atlas-flat-preview, canvas.maplibregl-canvas');
     let layers=[],rail=0,names=[];
     if(map?.getLayer('infrastructure-tracks')){
       rail=map.queryRenderedFeatures({layers:['infrastructure-tracks']}).length;
       layers=map.getStyle().layers.filter(l=>l.type==='symbol'&&/station/.test(l.id)).map(l=>l.id);
       names=[...new Set(map.queryRenderedFeatures({layers}).map(f=>f.properties.atlas_name??f.properties.name).filter(n=>/VisitedStop|UnseenStop|EnglishVisited|EnglishUnseen/.test(n)))];
     }else ({rail,names}=window.witness??{});
     return {rail,names,layers,ready:!!canvas?.width,version:document.querySelector('script[type="module"][src*="app.mjs"]')?.getAttribute('src'),controller:!!navigator.serviceWorker.controller,hash:location.hash};
   });
   const frame=async (url,want)=> {
     const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:14000});
     await page.locator(renderer==='canvas'?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas').waitFor(waits);
     if(renderer==='webgl')await page.evaluate(async()=>{window.fixtureMap=(await import(document.querySelector('script[type="module"]').src)).map;});
     const t=Date.now();let seen;
     while(Date.now()-t<(want?9000:2400)){
       seen=await read(page);
       if(want&&seen.rail>0&&seen.names.includes(want))break;
       await new Promise(r=>setTimeout(r,120));
     }
     return {...seen,navigationStatus:response.status(),fromWorker:response.fromServiceWorker()};
   };
   const storage=()=>page.evaluate(async()=>Object.fromEntries(await Promise.all((await caches.keys()).sort().map(async name=>[name,(await (await caches.open(name)).keys()).map(r=>new URL(r.url).pathname+new URL(r.url).search).sort()]))));
   try{
     up=true;railDown=false;phase=renderer+'-online';
     await open();
     const cold=await frame(mapURL(),expectedName);
     console.error(JSON.stringify({phase,cold,provider:trace.filter(t=>t.phase===phase&&t.scope==='provider').slice(0,4)}));
     assert.ok(cold.rail>0&&cold.names.includes(expectedName),'online rail+station control must paint');
     await page.waitForFunction(()=>!!navigator.serviceWorker.controller,null,waits);
     if(process.env.ATLAS_COLD_ONLY==='1'){
       await new Promise(r=>setTimeout(r,800));
       const coldFetches=await page.evaluate(()=>window.stationFetches);
       results.push({renderer,language,expectedName,build,cold,coldFetches,wire:trace.filter(t=>t.phase===phase)});
       continue;
     }
     const coldFetches=await page.evaluate(()=>window.stationFetches); phase=renderer+'-warm';
     const warm=await frame(mapURL(),expectedName);
     assert.ok(warm.rail>0&&warm.names.includes(expectedName),'online revisit must paint');
     const warmFetches=await page.evaluate(()=>window.stationFetches); const cacheBefore=await storage();
     assert.ok(Object.values(cacheBefore).flat().some(u=>u.includes('/app.mjs')),'real app shell must be in Cache Storage before intervention');
     await ctx.close();ctx=null;
     const httpEntries=(await readdir(join(profile,'cache2','entries'))).length;
     assert.ok(httpEntries>0,'HTTP cache must actually contain disk entries');
     if(clearHttp)await rm(join(profile,'cache2'),{recursive:true});
     railDown=true;
     for(const socket of sockets)socket.destroy();
     phase=renderer+'-rail-fault-known-after-restart';

     await open();
     const known=await frame(mapURL());
     console.error(JSON.stringify({phase,known}));
     assert.ok(known.fromWorker&&known.controller&&known.ready,'visited navigation must recover shell');
     assert.equal(known.version,warm.version);
     const cacheRestart=await storage();
     assert.deepEqual(cacheRestart,cacheBefore,'Cache Storage must still have the same entries after restart');
     const faults=trace.filter(x=>x.phase===phase&&x.scope==='provider'&&x.status===503);
     assert.ok(faults.length>0,'the app must hit the rail-only fault');
     assert.equal(trace.filter(x=>x.phase===phase&&x.scope==='provider'&&x.status===200).length,0);
     assert.equal(known.rail,0,'rail must not paint without the evicted bytes');
     assert.ok(!known.names.includes(expectedName),'station data must not paint without the evicted bytes');
     const shot=async name=>{
       const c=await page.locator(renderer==='webgl'?'canvas.maplibregl-canvas':'canvas.atlas-flat-preview').boundingBox();
       await page.screenshot({path:renderer+'-'+name+'.png',clip:{x:Math.floor(c.x+c.width/2-145),y:Math.floor(c.y+c.height/2-110),width:290,height:220}});
     };
     await shot('rail-unavailable');
     let onlineEvents=0;
     await page.exposeFunction('recordOnline',()=>{onlineEvents++;});
     await page.evaluate(()=>addEventListener('online',()=>window.recordOnline()));
     const sameUrl=page.url(), start=performance.now();
     railDown=false;phase=renderer+'-rail-restored-stationary';
     let stationary;
     do {
       stationary=await read(page);
       if(stationary.rail>0&&stationary.names.includes(expectedName)) break;
       await new Promise(r=>setTimeout(r,150));
     }while(performance.now()-start<15000);
     const stationaryMs=performance.now()-start;
     assert.equal(page.url(),sameUrl);
     assert.equal(onlineEvents,0);
     await shot('rail-restored-stationary');
     const recoveryFetches=await page.evaluate(()=>window.stationFetches); phase=renderer+'-healthy-reload';
     const reconnect=await frame(mapURL(),expectedName);
     assert.ok(reconnect.rail>0&&reconnect.names.includes(expectedName),'healthy same view must paint again');
     await shot('healthy-reload');
     results.push({renderer,coldFetches,warmFetches,recoveryFetches,httpEntries,build,cold,warm,known,stationary,stationaryMs,reconnect,onlineEvents,cacheEntries:Object.values(cacheRestart).flat().length,wire:trace.filter(t=>t.phase.startsWith(renderer+'-'))});
   }finally{await ctx?.close();}
 }
}finally{
 for(const s of sockets)s.destroy();
 await Promise.all([originServer,provider,proxy].map(s=>new Promise(ok=>s.close(ok))));
 await rm(dir,{force:true,recursive:true});
 console.log(JSON.stringify(results,null,2));
}
