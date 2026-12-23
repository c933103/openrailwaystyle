import {createServer} from 'node:http';import {readFile,writeFile} from 'node:fs/promises';import {resolve,join,extname} from 'node:path';
import {chromium} from '/opt/codex/cua_node/lib/node_modules/playwright/index.mjs';
import {installEmptyMapProviders,emptyReferenceFixture} from './scripts/checks/browser-renderer-fixture.mjs';
import {stationMarkerDiameter} from './styles/map-model.mjs';
const root=resolve('styles'), results={version:null,source:'afff8ea3256fa57e53959a28bb424a833a282ed0',main:'55a4567a9115425ba1ba7f4b144a919aa299b5d7',cases:[],errors:[],worldRequests:[],outside:[]};
const MIME={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.geojson':'application/geo+json','.png':'image/png','.woff2':'font/woff2','.svg':'image/svg+xml','.ttf':'font/ttf','.otf':'font/otf'};
const servers=[];async function serve(scope){const server=createServer(async(req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1'),p=u.pathname.replace(/^\//,'')||'index.html';
 if(p.includes('..'))return res.writeHead(404).end();
 const send=(b,t)=>res.writeHead(200,{'content-type':t,'content-length':b.length,'cache-control':'no-store'}).end(b);
 try{let b=await readFile(p==='app.mjs'&&scope==='old'?'../app.original':p==='station-world.mjs'&&scope==='old'?'../station-world.original':join(root,p));
 if(p==='app.mjs')b=Buffer.from(b.toString().replace('map._atlasRetainTileRead = labelProtocols.retainTileRead;','map._atlasRetainTileRead = labelProtocols.retainTileRead;window.__atlasFixtureMap=map;').replace('flatSourceContext=flat;','flatSourceContext=flat;window.__atlasFixtureFlat=flat;').replace('stationTarget=settings.stations?measureWebglStationGrowth','window.__growthCalls=(window.__growthCalls||0)+1;stationTarget=settings.stations?measureWebglStationGrowth').replace('if(!stationGrowthFrame&&webglStationFactor!==stationTarget)','window.__growthTarget=stationTarget;if(!stationGrowthFrame&&webglStationFactor!==stationTarget)'));
 if(p.startsWith('data/station-points/'))results.worldRequests.push({scope,p,bytes:b.length,status:200});
 return send(b,MIME[extname(p)]||'application/octet-stream');
 }catch(e){if(p.startsWith('data/station-points/')){results.worldRequests.push({scope,p,status:404});return res.writeHead(404).end();}
 const r=emptyReferenceFixture('/'+p);if(r)return send(r.json?Buffer.from(JSON.stringify(r.json)):r.body,r.contentType||'application/json');
 if(p.startsWith('data/')&&p.endsWith('/index.json'))return send(Buffer.from(JSON.stringify({tiles:[],bundles:[],zoom:3})),'application/json');return res.writeHead(404).end();}
});await new Promise(r=>server.listen(0,'127.0.0.1',r));servers.push(server);return 'http://127.0.0.1:'+server.address().port+'/'}
const browser=await chromium.launch({executablePath:resolve('../cft/chrome-headless-shell-linux64/chrome-headless-shell'),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});results.version=browser.version();
const configs=[
 {label:'mixed-four-cities',center:[124.5,37.9],zoom:6.3,projection:'mercator',pitch:0},
 {label:'Tokyo',center:[139.75,35.68],zoom:9,projection:'mercator',pitch:0},
 {label:'Mongolia',center:[109.2,45.2],zoom:9,projection:'mercator',pitch:0},
 {label:'mixed-globe',center:[124.5,37.9],zoom:6.3,projection:'globe',pitch:0},
 {label:'Mongolia-pitched',center:[109.2,45.2],zoom:9,projection:'mercator',pitch:55},
];
const view=async p=>p.evaluate(()=>{const m=window.__atlasFixtureMap,f=window.__atlasFixtureFlat;
 if(m){const id='station-world-dots';if(!m.getLayer(id))return null;const hits=m.queryRenderedFeatures({layers:[id]});const c=m.getCanvas(),r=m.getPaintProperty(id,'circle-radius'),s=m.getPaintProperty(id,'circle-stroke-width');const arr=hits.map(h=>{let p=m.project(h.geometry.coordinates);return {id:h.properties.id,p:[p.x,p.y],name:h.properties.name,coord:h.geometry.coordinates}});return {renderer:'WebGL',zoom:m.getZoom(),pitch:m.getPitch(),projection:m.getProjection()?.type,center:m.getCenter().toArray(),loaded:m.isSourceLoaded('stationWorld'),moving:m.isMoving(),radius:r,stroke:s,markerCount:new Set(arr.map(v=>v.id)).size,markers:arr.slice(0,12),cities:Object.fromEntries([['Seoul',[126.978,37.566]],['Pyongyang',[125.762,39.039]],['Yantai',[121.439,37.464]],['Yangyang',[128.619,38.076]]].map(([n,pos])=>{const q=m.project(pos);return [n,{pixel:[q.x,q.y],inView:q.x>=0&&q.x<c.clientWidth&&q.y>=0&&q.y<c.clientHeight,nearby:arr.filter(v=>Math.abs(v.coord[0]-pos[0])<.55&&Math.abs(v.coord[1]-pos[1])<.55).length}]})),target:window.__growthTarget,calls:window.__growthCalls||0};}
 if(f){const v=f.readSourcePoints('stationWorld',['atlas_station_points']);const d=document.querySelector('canvas.atlas-flat-preview');const arcs=window.__arcs.filter(v=>v.r>0&&v.x>=0&&v.x<d.width&&v.y>=0&&v.y<d.height);return {renderer:'Canvas',zoom:f.getZoom(),loaded:v.state==='ready',markerCount:new Set(v.features.map(x=>x.properties.id)).size,arcs:arcs.length,witness:arcs.slice(0,8),diameterMin:arcs.length?Math.min(...arcs.map(x=>2*x.r+x.line)):null,diameterMax:arcs.length?Math.max(...arcs.map(x=>2*x.r+x.line)):null};}return null;});
async function settle(p,ms=8000){let prev,stable=0,s;const until=Date.now()+ms;do{s=await view(p);let sig=s&&JSON.stringify([s.loaded,s.markerCount,s.radius,s.stroke,s.target,s.diameterMin,s.diameterMax]);if(s?.loaded&&s.markerCount>0&&sig===prev)stable++;else stable=0;prev=sig;if(stable>=3)return s;await p.waitForTimeout(180);}while(Date.now()<until);return {...s,timeout:true};}
const allScopes=(process.env.SCOPES||'old,fixed,canvas').split(',');
try{for(const scope of allScopes){const origin=await serve(scope==='canvas'?'old':scope);const context=await browser.newContext({viewport:{width:1200,height:720},deviceScaleFactor:1,serviceWorkers:'block'});await installEmptyMapProviders(context,origin,{firstParty:'network'});
 await context.addInitScript(useCanvas=>{if(useCanvas)localStorage.setItem('atlas_disable_webgl','1');else localStorage.removeItem('atlas_disable_webgl');sessionStorage.setItem('atlas_manual_projection','mercator');
  window.__arcs=[];const a=CanvasRenderingContext2D.prototype,clear=a.clearRect,arc=a.arc,stroke=a.stroke;
  a.clearRect=function(...v){if(this.canvas.classList.contains('atlas-flat-preview'))window.__arcs=[];return clear.apply(this,v)};a.arc=function(x,y,r,...v){if(this.canvas.classList.contains('atlas-flat-preview')){const t=this.getTransform();const q=t.transformPoint(new DOMPoint(x,y));this.__a={x:q.x,y:q.y,r:r*Math.hypot(t.a,t.b)};}return arc.call(this,x,y,r,...v)};a.stroke=function(...v){if(this.canvas.classList.contains('atlas-flat-preview')&&this.__a&&this.strokeStyle==='#657571'){const t=this.getTransform();window.__arcs.push({...this.__a,line:this.lineWidth*Math.hypot(t.a,t.b)});}this.__a=null;return stroke.apply(this,v)};
 },scope==='canvas');
 const p=await context.newPage();p.on('pageerror',e=>results.errors.push({scope,message:String(e)}));const first=configs[2];await p.goto(origin+'?mode=infrastructure&background=plain&stations=1&names=0&relief=0&transport=0&destinations=0&constraints=0&detail=0#'+first.zoom+'/'+first.center[1]+'/'+first.center[0]);
 await p.waitForFunction(()=>window.__atlasFixtureMap||window.__atlasFixtureFlat,null,{timeout:20000});
 await p.locator("#collapse").click();
 await p.waitForTimeout(350);
 for(const c of [configs[2]]){
 await p.evaluate(({center,zoom,projection,pitch})=>{const m=window.__atlasFixtureMap,f=window.__atlasFixtureFlat;if(m){m.jumpTo({center,zoom,pitch,bearing:0});if(m.getProjection()?.type!==projection)m.setProjection({type:projection});}else f.moveTo({center,zoom})},c);
 await p.waitForTimeout(600);const v=await settle(p);let d=v?.renderer==='WebGL'&&typeof v.radius==='number'?2*(v.radius+v.stroke):v?.diameterMin;
 const out={scope,...c,...v,baseDiameter:stationMarkerDiameter('infrastructure',v?.zoom??c.zoom),factor:d/stationMarkerDiameter('infrastructure',v?.zoom??c.zoom)};results.cases.push(out);console.log(JSON.stringify({scope,label:c.label,count:v?.markerCount,factor:out.factor,loaded:v?.loaded,timeout:v?.timeout,pitch:v?.pitch,projection:v?.projection,cities:v?.cities,diameterMin:v?.diameterMin,diameterMax:v?.diameterMax}));
 if(v?.markerCount){
 const surface=p.locator(scope==='canvas'?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas');
 await p.screenshot({path:'../toggle-'+scope+'-'+c.label+'-on.png'});
 const bitmap=async()=>surface.evaluate(e=>e.toDataURL('image/png')); const on=await bitmap();
 if(scope==='canvas')await p.locator('#stations').evaluate(e=>{if(e.checked)e.click()});
 else await p.evaluate(()=>window.__atlasFixtureMap.setLayoutProperty('station-world-dots','visibility','none'));
 await p.waitForTimeout(1200);
 if(scope==='canvas'){out.offArcs=await p.evaluate(()=>window.__arcs.length);out.offChecked=await p.locator('#stations').isChecked();out.offSamples=[];for(let i=0;i<12;i++){const d=await bitmap();out.offSamples.push({sameBitmap:d===on,arcs:await p.evaluate(()=>window.__arcs.length)});await p.waitForTimeout(100);}}
 else {out.offCount=await p.evaluate(()=>window.__atlasFixtureMap.queryRenderedFeatures({layers:['station-world-dots']}).length);}
 await p.screenshot({path:'../toggle-'+scope+'-'+c.label+'-off.png'});
 if(scope==='canvas')await p.locator('#stations').evaluate(e=>{if(!e.checked)e.click()});
 else await p.evaluate(()=>window.__atlasFixtureMap.setLayoutProperty('station-world-dots','visibility','visible'));
 }
 }

 await context.close();}
}catch(e){results.failure=String(e.stack||e);console.log(results.failure);process.exitCode=1;}
finally{await writeFile('../'+(process.env.RUN_NAME||'world')+'-mounted.json',JSON.stringify(results,null,2));await browser.close();for(const s of servers)s.close()}
