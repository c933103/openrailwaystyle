import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join,extname} from 'node:path';
import {chromium} from '/opt/codex/cua_node/lib/node_modules/playwright/index.mjs';
import {installEmptyMapProviders,emptyReferenceFixture} from '/tmp/atlas-browser0840/repo/scripts/checks/browser-renderer-fixture.mjs';
import geojsonvt from 'geojson-vt'; import vtpbf from 'vt-pbf';
import {stationMarkerDiameter, viewportStationGrowth,stationGrowthIdentity} from './site/map-model.mjs';
const P='standard_railway_text_stations', z=Number(process.env.ZOOM||13.4), y=37.0, lon=127;
const w=512*2**z/360, off=px=>px/w;
const make=(id,x,name='Same name')=>({type:'Feature',properties:{id:'node-'+id+'-train-station',name,feature:'station',state:'present',station:'train',station_size:'normal',railway:'station',train:'yes',osm_version:1},geometry:{type:'Point',coordinates:[lon+off(x),y]}});
const stations=[make(101,-220),make(102,100),make(201,650),make(202,658),make(203,740)]; // first and second isolated; two distinct same-named stations constrain shared density
const extra=Number(process.env.EXTRA||0);for(let i=0;i<extra;i++) {const a=make(10000+i,625+(i%40)*3,'Synthetic density');a.geometry.coordinates[1]=y+off(Math.floor(i/40)*3)*Math.cos(y*Math.PI/180);stations.push(a);}
const sparse=lon,mixed=lon+off(370),dense=lon+off(700);
const opts={maxZoom:18,indexMaxZoom:10,indexMaxPoints:0,tolerance:0,extent:4096,buffer:64};
const provider=geojsonvt({type:'FeatureCollection',features:stations},opts);
const rail=geojsonvt({type:'FeatureCollection',features:[{type:'Feature',properties:{id:'way-501',railway:'rail',state:'present',feature:'rail',name:'Synthetic rail'},geometry:{type:'LineString',coordinates:[[lon+off(-1400),y],[lon+off(1600),y]]}}]},opts);
const payload=(idx,layer,z,x,y)=>{let t=idx.getTile(z,x,y);return t?Buffer.from(vtpbf.fromGeojsonVt({[layer]:t},{version:2,extent:4096})):Buffer.alloc(0)};
const MIME={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.geojson':'application/geo+json','.png':'image/png','.woff2':'font/woff2','.svg':'image/svg+xml'};
let errors=[],outside=[],trace=[],failTile=process.env.FAULT==='1';
const srv=createServer(async(req,res)=>{const u=new URL(req.url,'http://localhost'),[,scope,...parts]=u.pathname.split('/'),p=parts.join('/')||'index.html';
 if(!['old','fixed','canvas'].includes(scope)||p.includes('..'))return res.writeHead(404).end();
 const send=(b,t)=>res.writeHead(200,{'content-type':t,'content-length':b.length,'cache-control':'no-store'}).end(b);
 if(p.startsWith('data/')){const r=emptyReferenceFixture('/'+p);if(r)return send(r.json?Buffer.from(JSON.stringify(r.json)):r.body,r.contentType||'application/json');if(p.endsWith('/index.json'))return send(Buffer.from(JSON.stringify({tiles:[],bundles:[],zoom:3})),'application/json');return res.writeHead(404).end()}
 if(p==='major-stations.geojson')return send(Buffer.from('{"type":"FeatureCollection","features":[]}'),'application/geo+json');
 try{let b=await readFile(p==='app.mjs'&&scope!=='fixed'?'app-old.mjs':p==='station-world.mjs'&&scope!=='fixed'?'station-world-old.mjs':join('site',p));
 if(p==='station-world.mjs')b=Buffer.from(b.toString().replace('export function measureWebglStationGrowth(','function measureGrowthOriginal(')+'\nexport function measureWebglStationGrowth(...a){const t=performance.now();try{return measureGrowthOriginal(...a)}finally{(window.__growthTimings??=[]).push(performance.now()-t)}}\n');
 if(p==='app.mjs')b=Buffer.from(b.toString().replace('map._atlasRetainTileRead = labelProtocols.retainTileRead;','map._atlasRetainTileRead = labelProtocols.retainTileRead;window.__atlasFixtureMap=map;').replace('flatSourceContext=flat;','flatSourceContext=flat;window.__atlasFixtureFlat=flat;').replace('stationTarget=settings.stations?measureWebglStationGrowth','window.__growthCalls=(window.__growthCalls||0)+1;stationTarget=settings.stations?measureWebglStationGrowth').replace('const refreshStationGrowth=()=>{','const refreshStationGrowth=()=>{window.__growthRefresh=(window.__growthRefresh||0)+1;').replace('const refreshStationGrowth=(force=true)=>{','const refreshStationGrowth=(force=true)=>{window.__growthRefresh=(window.__growthRefresh||0)+1;'));
 return send(b,MIME[extname(p)]||'application/octet-stream')}catch{return res.writeHead(404).end()}
});
await new Promise(r=>srv.listen(0,'127.0.0.1',r)); const origin='http://127.0.0.1:'+srv.address().port+'/';
const browser=await chromium.launch({executablePath:resolve('../atlas-0240-projection/cft/chrome-headless-shell-linux64/chrome-headless-shell'),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const context=await browser.newContext({viewport:{width:960,height:640},deviceScaleFactor:1,serviceWorkers:'block'});
await installEmptyMapProviders(context,origin,{firstParty:'network'});
await context.route('**/*',async route=>{const u=new URL(route.request().url());if(u.href.startsWith(origin))return route.fallback();
 if(u.origin==='https://openrailwaymap.app'){const m=/^\/([^/]+)\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/.exec(u.pathname);if(m){const [ds,z,x,y]=m.slice(1);let b=Buffer.alloc(0);if(ds.startsWith(P+',')||ds===P){if(failTile&&+z===13&&+x===6986&&+y===3188){trace.push({ds,z:+z,x:+x,y:+y,status:503});return route.fulfill({status:503,body:'synthetic unavailable'});}b=payload(provider,P,+z,+x,+y);}else if(ds.startsWith('railway_line_high'))b=payload(rail,'railway_line_high',+z,+x,+y);trace.push({ds,z:+z,x:+x,y:+y,bytes:b.length});return route.fulfill({contentType:'application/x-protobuf',body:b});}}
 return route.fallback();});
await context.addInitScript(()=>{if(location.pathname.startsWith('/canvas/'))localStorage.setItem('atlas_disable_webgl','1');else localStorage.removeItem('atlas_disable_webgl');
 const proto=CanvasRenderingContext2D.prototype, reset=proto.clearRect,arc=proto.arc,stroke=proto.stroke;
 window.__arcs=[];proto.clearRect=function(...args){if(this.canvas.classList.contains('atlas-flat-preview'))window.__arcs=[];return reset.apply(this,args)};
 proto.arc=function(x,y,r,...a){if(this.canvas.classList.contains('atlas-flat-preview')){const m=this.getTransform(),q=m.transformPoint(new DOMPoint(x,y));this.__arc={x:q.x,y:q.y,r:r*Math.hypot(m.a,m.b)};}return arc.call(this,x,y,r,...a)};
 proto.stroke=function(...a){if(this.canvas.classList.contains('atlas-flat-preview')&&this.__arc&&this.strokeStyle==='#657571'){const m=this.getTransform();window.__arcs.push({...this.__arc,line:this.lineWidth*Math.hypot(m.a,m.b)});}this.__arc=null;return stroke.apply(this,a)};});
const results={browser:browser.version(),fixture:{z,y,sparse,mixed,dense,stationCount:stations.length,stations:stations.slice(0,5)},cases:[],trace,errors};
const baseDiameter=stationMarkerDiameter('infrastructure',z);
async function open(scope){const p=await context.newPage();p.on('pageerror',e=>errors.push({scope,error:String(e.stack??e)}));await p.goto(origin+scope+'/?background=plain&stations=1&names=0&relief=0&transport=0&destinations=0&constraints=0&detail=0#'+z+'/'+y+'/'+sparse);await p.waitForFunction(()=>window.__atlasFixtureFlat||(document.body.dataset.mapReady==='true'&&window.__atlasFixtureMap),null,{timeout:30000});return p}
async function state(p){return p.evaluate(({baseDiameter})=>{const m=window.__atlasFixtureMap,f=window.__atlasFixtureFlat;
 if(m){const id='station-stations-dots',r=m.getPaintProperty(id,'circle-radius'),s=m.getPaintProperty(id,'circle-stroke-width');const hits=m.getLayer(id)?m.queryRenderedFeatures([[0,0],[m.getCanvas().clientWidth,m.getCanvas().clientHeight]],{layers:[id]}):[];return {renderer:'native',center:m.getCenter().lng,moving:m.isMoving(),loaded:m.isSourceLoaded('stations'),factor:(r+s)*2/baseDiameter,markerCount:new Set(hits.map(h=>h.properties.id)).size,markerIds:[...new Set(hits.map(h=>h.properties.id))].filter(id=>/^node-(101|102|201|202|203)-/.test(id)),markerPixels:hits.slice(0,8).map(h=>({id:h.properties.id,point:[m.project(h.geometry.coordinates).x,m.project(h.geometry.coordinates).y]})),radius:r,stroke:s,calls:window.__growthCalls||0,refreshes:window.__growthRefresh||0};}
 if(f){const raw=f.readSourcePoints('stations',['standard_railway_text_stations']);const a=window.__arcs.filter(v=>v.r>0);return {renderer:'canvas',center:f.getCenter?.()??null,loaded:raw.state==='ready',arcs:a,markerIds:[...new Set(raw.features.map(v=>v.properties.id))],factor:a.length?(a[0].r+a[0].line/2)*2/baseDiameter:null};}
 return null;
 },{baseDiameter})}
async function wait(p,test,ms=20000){let t=Date.now(),s;do{s=await state(p);if(s&&test(s))return s;await p.waitForTimeout(150)}while(Date.now()-t<ms);throw Error('not settled '+JSON.stringify(s))}
async function settled(p,label,pos,scope){await p.evaluate(({p,z,y})=>{if(window.__atlasFixtureMap)window.__atlasFixtureMap.jumpTo({center:[p,y],zoom:z});else window.__atlasFixtureFlat.moveTo({center:[p,y],zoom:z})},{p:pos,z,y});await p.waitForTimeout(800);let v=await wait(p,s=>s.loaded&&s.factor!=null);await p.waitForTimeout(800);v=await state(p);console.log(label,JSON.stringify(v));results.cases.push({scope,label,...v});return v}
try{
for(const scope of (process.env.SCOPES||'old,canvas,fixed').split(',')){
 const p=await open(scope);
 if(process.env.FAULT==='1'){
  const bad=await wait(p,s=>s.factor!=null&&s.factor<1.05&&s.markerIds.length>=1&&trace.some(t=>t.status===503),20000);await p.waitForTimeout(500);
  const observed=await state(p);results.cases.push({scope,label:'failed-provider',...observed});assert(observed.factor<1.05);assert(observed.markerIds.includes('node-101-train-station'));
  console.log(scope,'failed-provider',JSON.stringify(observed));
  failTile=false;await p.reload();await p.waitForFunction(()=>window.__atlasFixtureFlat||(document.body.dataset.mapReady==='true'&&window.__atlasFixtureMap),null,{timeout:25000});
  const recovered=await wait(p,s=>s.loaded&&s.factor>1.6&&s.markerIds.includes('node-102-train-station'),25000);results.cases.push({scope,label:'fresh-recovery',...recovered});console.log(scope,'fresh-recovery',JSON.stringify(recovered));
  await p.close();continue;
 }
 const a=await wait(p,s=>s.loaded&&s.factor>1.6);await p.waitForTimeout(800);const start=await state(p);results.cases.push({scope,label:'sparse',...start});console.log(scope,'sparse',JSON.stringify(start));if(process.env.SHOTS==='1')await p.screenshot({path:scope+'-sparse.png'});
 if(scope!=='canvas'){
  // Long normal animated pan, keeping the dense same-name pair in the viewport
  // for more than a second before the move ends.
  const moving=await p.evaluate(({mixed,y,baseDiameter})=>new Promise(resolve=>{
   const m=window.__atlasFixtureMap,id='station-stations-dots',samples=[],t0=performance.now();
   m.easeTo({center:[mixed,y],duration:2800,essential:true,easing:t=>t});
   let t=setInterval(()=>{const r=m.getPaintProperty(id,'circle-radius'),s=m.getPaintProperty(id,'circle-stroke-width');
    const hits=m.queryRenderedFeatures([[0,0],[m.getCanvas().clientWidth,m.getCanvas().clientHeight]],{layers:[id]});
    samples.push({elapsed:performance.now()-t0,center:m.getCenter().lng,moving:m.isMoving(),loaded:m.isSourceLoaded('stations'),factor:(r+s)*2/baseDiameter,markerCount:new Set(hits.map(h=>h.properties.id)).size,markerIds:[...new Set(hits.map(h=>h.properties.id))].filter(id=>/^node-(101|102|201|202|203)-/.test(id)),calls:window.__growthCalls||0,refreshes:window.__growthRefresh||0});
    if(!m.isMoving()||performance.now()-t0>4500){clearInterval(t);resolve(samples)}
   },100);
  }),{mixed,y,baseDiameter});
  results.cases.push({scope,label:'moving',samples:moving});const loadedDense=moving.filter(s=>s.moving&&s.loaded&&s.markerIds.includes('node-201-train-station')&&s.markerIds.includes('node-202-train-station'));
  console.log(scope,'moving dense samples',loadedDense.length,'min',Math.min(...loadedDense.map(s=>s.factor)),'max',Math.max(...loadedDense.map(s=>s.factor)));
  assert(loadedDense.length>2,'fixture must include both dense stations while moving with loaded source');if(scope==='old')assert(loadedDense.every(s=>s.factor>1.5),'old behavior should hold inflated factor');else assert(loadedDense.slice(-3).some(s=>s.factor<1.2),'fixed must shrink before movement ends');
  await p.waitForTimeout(650);const end=await wait(p,s=>!s.moving&&s.factor<1.05,6000);results.cases.push({scope,label:'mixed',...end});console.log(scope,'mixed',JSON.stringify(end));if(process.env.SHOTS==='1')await p.screenshot({path:scope+'-mixed.png'});assert(end.factor<1.05);
 } else {const mixedState=await settled(p,'mixed',mixed,scope);assert(mixedState.factor<1.05);const visible=mixedState.arcs.filter(a=>a.x>=0&&a.x<960);assert(visible.length>=4);assert(visible.every(v=>Math.abs((v.r+v.line/2)*2/baseDiameter-1)<.001),'all mixed-view Canvas circles must use factor 1');if(process.env.SHOTS==='1')await p.screenshot({path:scope+'-mixed.png'});}
 await settled(p,'dense',dense,scope);const ret=await settled(p,'return',sparse,scope);assert(ret.factor>1.6);
 if(scope!=='canvas'){
 const reverse=await p.evaluate(({mixed,sparse,z,y,baseDiameter})=>new Promise(resolve=>{const m=window.__atlasFixtureMap,id='station-stations-dots',samples=[],t0=performance.now();
 m.jumpTo({center:[mixed,y],zoom:z});setTimeout(()=>m.easeTo({center:[sparse,y],duration:2200,essential:true,easing:t=>t}),600);
 const t=setInterval(()=>{const r=m.getPaintProperty(id,'circle-radius'),s=m.getPaintProperty(id,'circle-stroke-width');samples.push({elapsed:performance.now()-t0,moving:m.isMoving(),center:m.getCenter().lng,factor:(r+s)*2/baseDiameter});if(performance.now()-t0>3100){clearInterval(t);resolve(samples)}},100);
 }),{mixed,sparse,z,y,baseDiameter});
 results.cases.push({scope,label:'reverse',samples:reverse});
 assert(reverse.at(-1).factor>1.6);
 if(scope==='fixed')assert(reverse.some(s=>s.moving&&s.factor>1.5),'growth should recover before return settles');
 const timings=await p.evaluate(()=>window.__growthTimings||[]);const sorted=[...timings].sort((a,b)=>a-b);results.cases.push({scope,label:'growth-query-cost',count:sorted.length,p50:sorted[Math.floor(sorted.length*.5)],p95:sorted[Math.floor(sorted.length*.95)],max:sorted.at(-1),timings});
 }
 
 await p.close();
}
assert.equal(errors.length,0);
}catch(e){results.failure=String(e.stack??e);console.log(results.failure);process.exitCode=1}
finally{await writeFile((process.env.RUN_NAME||process.env.SCOPES||'all')+'-density-mounted-results.json',JSON.stringify(results,null,2));await browser.close();srv.close()}
