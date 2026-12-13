import assert from 'node:assert/strict';
import {appendFile,readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {createServer} from 'node:http';
import geojsonVt from 'geojson-vt';
import {ormVectorFixture} from './checks/orm-vector-fixture.mjs';
import {createPreviewServer} from './serve.mjs';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
const root=process.env.ATLAS_DATA??'/tmp/atlas-1140';
const out=process.env.ATLAS_OUTPUT??root;
await mkdir(out,{recursive:true});
const manifest={generation:'synthetic-sparse-corridor-v1'};
const centre=[31.25,46.375];
const mn=['ᠮᠣᠩᠭᠣᠯ','ᠤᠯᠠᠭᠠᠨ','ᠪᠠᠭᠠᠲᠤᠷ','ᠰᠠᠶᠢᠨ','ᠬᠡᠷᠡᠮ','ᠲᠥᠮᠥᠷ'];
const fixtureName=i=>process.env.ATLAS_LABEL_OFF?'':mn[i%mn.length];
const rail={type:'Feature',id:97000,properties:{id:'way-97000',feature:'rail',usage:'main',state:'present',name:'Fixture Main'},geometry:{type:'LineString',coordinates:[[-.20,-.0008],[-.040,0],[.045,0],[.20,.001]].map(([x,y])=>[centre[0]+x,centre[1]+y])}};
const stations=[-.032,0,.032].map((x,i)=>({type:'Feature',id:97001+i,properties:{id:'node-'+(97001+i),feature:'station',state:'present',name:fixtureName(i)},geometry:{type:'Point',coordinates:[centre[0]+x,centre[1]]}}));
const index=features=>geojsonVt({type:'FeatureCollection',features},{maxZoom:18,indexMaxZoom:7});
const denseRails=Array.from({length:220},(_,i)=>{
 const x=(i%22-11)*.0025,y=(Math.floor(i/22)-5)*.0045,id=98000+i;
 return {type:'Feature',id,properties:{id:'way-'+id,feature:'rail',usage:'main',state:'present',name:'Dense corridor '+i},geometry:{type:'LineString',coordinates:Array.from({length:29},(_,j)=>[centre[0]+x+(j-14)*.00058,centre[1]+y+.00035*Math.sin((j+i)/4)])}};
});
const denseStops=Array.from({length:420},(_,i)=>{
 const x=(i%28-14)*.0021,y=(Math.floor(i/28)-7)*.0031,id=99000+i;
 return {type:'Feature',id,properties:{id:'node-'+id,feature:'station',state:'present',name:fixtureName(i)},geometry:{type:'Point',coordinates:[centre[0]+x,centre[1]+y]}};
});
const term=(rr,ss)=>{
 const mask=process.env.ATLAS_PIXEL_CONTROL; const rails=index(mask==='no-rail'||mask==='blank'?[]:rr),stops=index(mask==='no-station'||mask==='blank'?[]:ss);
 return {railway_line_high:rails,standard_railway_text_stations:stops,standard_railway_text_stations_med:stops,standard_railway_text_stations_low:stops};
};
const packs={sparse:term([rail],stations),dense:term([rail,...denseRails],[...stations,...denseStops])};
const port=createPreviewServer({root:'styles'});
const server=createServer((req,res)=>{
 if(req.url==='/__blank-harness')return res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'}).end('<!doctype html><title>Fixture priming</title><link rel="icon" href="data:,">');
 return port.emit('request',req,res);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port+'/';
const chromiumPath=process.env.CHROMIUM_EXECUTABLE;
const engine=process.env.ATLAS_ENGINE??'chromium';
const browser=await launchBrowser({engine,executablePath:engine==='firefox'?process.env.FIREFOX_EXECUTABLE:chromiumPath, ...(engine==='chromium'?{args:['--disable-background-networking']}: {})});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const bytesFor=(group,z,x,y,blank,density)=>ormVectorFixture('/'+[group,z,x,y].join('/'),blank?{}:packs[density],undefined,{emptyLayers:true}).body;
const modes=(process.env.ATLAS_MODES??'webgl:sparse,canvas:dense,webgl:dense,canvas:sparse,canvas:sparse,webgl:dense,canvas:dense,webgl:sparse').split(',').map(v=>v.split(':'));
const screen=process.env.ATLAS_SCREEN==='1';
await writeFile(out+'/fixture.json',JSON.stringify({manifest,centre,rail,stations,denseRails,denseStops}));
for(const [sample,[mode,density='sparse']] of modes.entries()){
 const arm=process.env.ATLAS_VARIANT??'before'; const canvas=mode==='canvas', blank=process.env.ATLAS_BLANK==='1';
 const mobile=process.env.ATLAS_DPR2==='1';
 const ctx=await browser.newContext({viewport:mobile?{width:460,height:780}:{width:960,height:640},deviceScaleFactor:Number(process.env.ATLAS_SCALE_FACTOR??(mobile?2:1)),hasTouch:mobile});
 const started=performance.now(), ledger=[], errors=[];let phase='cold';
 try{
  await installEmptyMapProviders(ctx,base,{firstParty:'network'});
  await ctx.addInitScript(({canvas,blockWebGL})=>{
   if (blockWebGL) {
     const orig=HTMLCanvasElement.prototype.getContext;
     HTMLCanvasElement.prototype.getContext=function(type,...args){
       if (typeof type==='string' && type.startsWith('webgl')) return null;
       return orig.call(this,type,...args);
     };
   }
   sessionStorage.setItem('atlas_manual_projection','mercator');
   if(canvas&&!blockWebGL)localStorage.setItem('atlas_disable_webgl','1');
   const s=window.__profile={frames:[],inputs:[],tasks:[],events:[],submits:[],dom:[],start:performance.timeOrigin,anchor:performance.mark('atlas-profile:init-anchor').startTime};
   for(const type of ['wheel','pointerdown','pointermove','pointerup','click'])
     window.addEventListener(type,e=>{if(e.isTrusted&&s.inputs.length<800)s.inputs.push([type,e.timeStamp,performance.now()]);},true);
   for(const [type,dest] of [['longtask','tasks'],['event','events']])if(PerformanceObserver.supportedEntryTypes.includes(type))
     new PerformanceObserver(l=>{s[dest].push(...l.getEntries().map(e=>[e.name,e.startTime,e.duration,e.processingStart??null,e.processingEnd??null]));}).observe({type,buffered:true,...(type==='event'?{durationThreshold:16}:{})});
   function frame(t){s.frames.push(t);requestAnimationFrame(frame);}requestAnimationFrame(frame);
   // Stamp draw submissions without reading the bitmap or injecting synchronous GPU work.
   if(canvas){
     const p=CanvasRenderingContext2D.prototype,{arc,stroke,clearRect,fillText}=p;
     let f;
     const matches=o=>o.canvas.classList.contains('atlas-flat-preview');
     p.clearRect=function(...v){if(matches(this)){f={t:performance.now(),rail:0,station:0,text:0};s.submits.push(f);}return clearRect.apply(this,v);};
     p.arc=function(...v){if(f&&matches(this))this.__profileArc=true;return arc.apply(this,v);};
     p.stroke=function(...v){if(f&&matches(this)){if(this.__profileArc&&this.strokeStyle==='#657571')f.station++;else if(!this.__profileArc&&['#d7191c','#8226b0','#df7900','#c2185b','#747d86','#00865a','#2356b6'].includes(this.strokeStyle))f.rail++;this.__profileArc=false;}return stroke.apply(this,v);};
     p.fillText=function(...v){if(f&&matches(this)&&/Fixture/.test(v[0]))f.text++;return fillText.apply(this,v);};
   }
  },{canvas,blockWebGL:process.env.ATLAS_NO_GPU==='1'});
  const page=await ctx.newPage();
  const kernelLog=[],fontSlices=[];
  page.on("pageerror",e=>console.error("startup",e)); page.on("response",r=>{if(r.status()>=400)console.error("http",r.status(),r.url());});
  await page.route(u=>u.pathname==='/vendor/tile-labels.js'&&u.href.startsWith(base),r=>r.fulfill({contentType:'text/javascript',path:'styles/vendor/tile-labels-'+arm+'.js'}));
  await page.route(u=>u.pathname==='/fonts/world-v1/index.json',r=>r.fulfill({json:{families:{mongolian:{400:[24],700:[24]}}}}));
  await page.route(u=>u.pathname.startsWith('/fonts/world-v1/mongolian-')&&u.pathname.endsWith('-018.woff2'),async r=>{const start=performance.now(),row={phase,start};fontSlices.push(row);const body=await readFile('tests/fixtures/mongolian-font/mongolian-400-018.woff2');await wait(+(process.env.ATLAS_FONT_DELAY??0));Object.assign(row,{finished:performance.now(),size:body.length});return r.fulfill({contentType:'font/woff2',body});});

  const glyphLedger=[];
  let glyphs=null;
  if(true) {
    glyphs=await readFile('tests/fixtures/browser-glyphs/0-255.pbf');
    await page.route(u=>u.hostname!=='127.0.0.1'&&u.pathname.includes('/fonts/'),async route=>{
     const u=new URL(route.request().url()),begin=performance.now(),hold=+(process.env.ATLAS_GLYPH_HOLD??0);
     await wait(hold);
     const record=[phase,u.pathname,performance.timeOrigin+begin,performance.timeOrigin+performance.now(),/0-255\.pbf$/.test(u.pathname)?glyphs.length:0];
     glyphLedger.push(record);
     return record[4]?route.fulfill({contentType:'application/x-protobuf',body:glyphs}):route.fulfill({status:404,body:''});
    });
  }

  page.on('console',m=>{
    const x=m.text();
    if(process.env.ATLAS_DEBUG)console.error(m.type(),x);
    if(x.startsWith('atlas-kernel '))try{kernelLog.push([...JSON.parse(x.slice(13)),phase]);}catch(e){errors.push('kernel log could not parse');}
  });
  if(process.env.ATLAS_KERNEL==='1'){
   const emit='(s,u,t,dt,n)=>console.debug("atlas-kernel "+JSON.stringify([s,u,t,dt,n]))';
   const siteReplace=(body,from,to,count=1)=>{
     assert.equal(body.split(from).length-1,count,from);
     return body.replaceAll(from,to);
   };
   if(canvas){

     // The live Canvas entry imports this generated asset, not flat-vector.mjs.
     const path='/vendor/flat-browser.js';
     let body=await readFile('styles'+path,'utf8');
     const envelope='function oo(e,t){let n=e.byteLength?new _s.VectorTile(new Ts.default(new Uint8Array(e))):null,r=new Map,i=!1;';
     body=siteReplace(body,envelope,'function oo(e,t){const atlasT=performance.now();let n=e.byteLength?new _s.VectorTile(new Ts.default(new Uint8Array(e))):null,r=new Map,i=!1;('+emit+')("canvas-envelope","",performance.timeOrigin+atlasT,performance.now()-atlasT,e.byteLength);');
     const decode='l=()=>Array.from({length:s.length},(u,c)=>{';
     const boundary='paths:p.loadGeometry()}});return t&&!i?t.read(r,o,l,a):l()';
     body=siteReplace(body,decode,'l=()=>{const atlasT=performance.now(),ans=Array.from({length:s.length},(u,c)=>{');
     body=siteReplace(body,boundary,'paths:p.loadGeometry()}});('+emit+')("canvas-layer",o,performance.timeOrigin+atlasT,performance.now()-atlasT,s.length);return ans;};return t&&!i?t.read(r,o,l,a):l()');
     await page.route(u=>u.href.startsWith(base)&&u.pathname===path,r=>r.fulfill({contentType:'text/javascript',body}));
   }else{
     const path='/vendor/maplibre-gl-5.24.0-atlas.10.js';
     let body=await readFile('styles'+path,'utf8');
     const oldHash=createHash('sha256').update(body).digest('hex');
     const declaration='loadVectorTile(t,i){try{return {vectorTile:"mlt"!==t.encoding?new e.cV(new e.cW(i)):new e.cX(i),rawData:i}}catch(s)';
     const newDecl='loadVectorTile(t,i){try{const atlasT=performance.now(),atlasV="mlt"!==t.encoding?new e.cV(new e.cW(i)):new e.cX(i);('+emit+')("webgl-envelope",t.request?.url,performance.timeOrigin+atlasT,performance.now()-atlasT,i.byteLength);return {vectorTile:atlasV,rawData:i}}catch(s)';
     body=siteReplace(body,declaration,newDecl);
     const parse='let r=yield t.parse(t.vectorTile,this.layerIndex,this.availableImages,this.actor,i.subdivisionGranularity);if(s)';
     const newParse='const atlasT=performance.now();let r=yield t.parse(t.vectorTile,this.layerIndex,this.availableImages,this.actor,i.subdivisionGranularity);('+emit+')("webgl-parse-wall",i.request?.url,performance.timeOrigin+atlasT,performance.now()-atlasT,s?.rawData?.byteLength);if(s)';
     body=siteReplace(body,parse,newParse);

     // Place stamps around the actual synchronous loops, not around chained
     // worker promises. The dependency interval is explicitly wall time.
     const before='this.status="parsing",this.data=t,this.collisionBoxArray=new e.ae;';
     const after='const g=e.bY(d.glyphDependencies,(e=>Object.keys(e).map(Number)));';
     const paused='const[w,b,I,T]=yield Promise.all([p,y,m,S]),k=new i(w),x=new e.cN(b,I);';
     const ended='return this.status="done",{buckets:Object.values(h).filter';
     body=siteReplace(body,before,'const atlasLoop=performance.now(),atlasName=this.source+"/"+this.tileID.canonical.z+"/"+this.tileID.canonical.x+"/"+this.tileID.canonical.y;'+before);
     body=siteReplace(body,after,'const atlasGlyph=performance.now();('+emit+')("webgl-populate-sync",atlasName,performance.timeOrigin+atlasLoop,atlasGlyph-atlasLoop,Object.keys(h).length);'+after);
     body=siteReplace(body,paused,'const[w,b,I,T]=yield Promise.all([p,y,m,S]); const atlasSecond=performance.now();('+emit+')("webgl-dependencies-wall",atlasName,performance.timeOrigin+atlasGlyph,atlasSecond-atlasGlyph,[Object.keys(g).length,f.length,v.length,Object.keys(_).length]);const k=new i(w),x=new e.cN(b,I);');
     body=siteReplace(body,ended,'('+emit+')("webgl-after-dependencies-sync",atlasName,performance.timeOrigin+atlasSecond,performance.now()-atlasSecond,Object.keys(h).length);'+ended);

     const bundleSHA='bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86';
     assert.equal(oldHash,bundleSHA,'expected exact deployed input asset');
     const mark='(s,id,v)=>console.debug("atlas-kernel "+JSON.stringify([s,id,performance.timeOrigin+performance.now(),0,v??null]))';
     const x=(a,b)=>body=siteReplace(body,a,b);
     // Save message IDs separately on each actor, without modifying message bytes.
     x('this.target.postMessage(a,{transfer:o});}))}',
       'if(t.type==="GG"){(this.__atg??=new Set).add(i);('+mark+')("glyph-worker-post",i,t.data?.tileID?.key);}this.target.postMessage(a,{transfer:o});}))}');
     x('if((s||o)&&(!e.targetMapId||this.mapId===e.targetMapId)){if("<cancel>"===e.type)',
       'if((s||o)&&(!e.targetMapId||this.mapId===e.targetMapId)){if(e.type==="GG")('+mark+')("glyph-main-receive",n);if(e.type==="<response>"&&this.__atg?.has(n))('+mark+')("glyph-worker-receive",n);if("<cancel>"===e.type)');
     x('return void(n.error?e.reject(P(vs(n.error))):e.resolve(vs(n.data)))}if(!this.messageHandlers[n.type])',
       'const atlasReply=this.__atg?.delete(t);if(atlasReply)('+mark+')("glyph-worker-process",t,!!n.error);const atlasResult=n.error?e.reject(P(vs(n.error))):e.resolve(vs(n.data));if(atlasReply)('+mark+')("glyph-worker-resolved",t);return void atlasResult}if(!this.messageHandlers[n.type])');
     x('try{const i=yield this.messageHandlers[n.type](n.sourceMapId,e,r);this.completeTask(t,null,i);}',
       'try{if(n.type==="GG")('+mark+')("glyph-main-handler-start",t,[Object.keys(e.stacks).length,Object.values(e.stacks).reduce((a,b)=>a+b.length,0)]);const i=yield this.messageHandlers[n.type](n.sourceMapId,e,r);if(n.type==="GG")('+mark+')("glyph-main-handler-end",t);this.completeTask(t,null,i);if(n.type==="GG")('+mark+')("glyph-main-post-return",t);}');
     x('l=yield t.o(n,new AbortController);if(!(null==l?void 0:l.data))',
       'l=yield t.o(n,new AbortController);('+mark+')("glyph-body-return",String(i),l?.data?.byteLength);if(!(null==l?void 0:l.data))');
     x('for(const e of t.q(l.data))c[e.id]=e;return c}))},T.TinySDF',
       'for(const e of t.q(l.data))c[e.id]=e;('+mark+')("glyph-pbf-parsed",String(i),Object.keys(c).length);return c}))},T.TinySDF');
     x('const i=yield Promise.all(t),o={};for(const{stack:e,id:t,glyph:a}of i)o[e]||(o[e]={}),o[e][t]=a&&{id:a.id,bitmap:a.bitmap.clone(),metrics:a.metrics};return o}))}_getAndCache',
       'const i=yield Promise.all(t),o={};const atlasClone=performance.now();for(const{stack:e,id:t,glyph:a}of i)o[e]||(o[e]={}),o[e][t]=a&&{id:a.id,bitmap:a.bitmap.clone(),metrics:a.metrics};('+mark+')("glyph-bitmap-clone",String(i.length),performance.now()-atlasClone);return o}))}_getAndCache');
     const hash=createHash('sha256').update(body).digest('hex');
     const controls=siteReplace(await readFile('styles/map-controls.mjs','utf8'),oldHash,hash);
     await page.route(u=>u.href.startsWith(base)&&u.pathname===path,r=>r.fulfill({contentType:'text/javascript',body}));
     await page.route(u=>u.href.startsWith(base)&&u.pathname==='/map-controls.mjs',r=>r.fulfill({contentType:'text/javascript',body:controls}));
   }
  }

  if(process.env.ATLAS_GATE==='1'){
   const hook='(phase,url,more)=>{const trace=globalThis.__atlasAdmission??=[];if(trace.length<10000)trace.push([performance.now(),phase,String(url??""),more]);}';
   const modules={
    '/app.mjs': [
     ['  const [, labelCode, style, basemapArchive] = await Promise.all([libraries, labels, styleResponse, prepareBasemap]);', ' AFTER_STYLE_READY'],
     ['      map = new maplibregl.Map({',' MAP_CONSTRUCTOR'],
     ['      map._atlasRetainTileRead = labelProtocols.retainTileRead;',' CONSTRUCTOR_END'],
     ["  map.on('style.load', installDrawing);",' MAP_EVENTS'],
     ['  const styleReady = () => {',' STYLE_CALLBACK'],
     ["    applySettings(); applyUnits(); updateStatus(); updatePolar();",' READY_STAMP'],
     ['    const flat=mountFlatMap({',' CANVAS_MOUNT'],
    ],
    '/vendor/tile-labels.js':[
     ['e.addProtocol("atlasstation",async(d,p)=>{',' BUNDLE_STATION'],
     ['let w=p.url.slice(`${d}://`.length);',' BUNDLE_RAIL'],
     ['y=String(y);let T=E(y,p);',' BUNDLE_REQUEST'],
     ['f.started++;try{let T=',' BUNDLE_SEND'],
     ['o.set(y.key,v),m(y,null,v)',' BUNDLE_BYTES'],
    ],
   };
   const insert=(stage)=>({
     BUNDLE_STATION:`(${hook})('station-protocol',d.url,d.type);`,
     BUNDLE_RAIL:`(${hook})('rail-protocol',p.url,p.type);`,
     BUNDLE_REQUEST:`(${hook})('pool-request',y,{priority:A,active:h,originActive:l.get(new URL(y).origin)||0});`,
     BUNDLE_SEND:`(${hook})('pool-send',y.url,{priority:y.priority,active:h,originActive:l.get(y.origin)||0});`,
     BUNDLE_BYTES:`(${hook})('pool-bytes',y.url,v.byteLength),`,
     AFTER_STYLE_READY:`\n  (${hook})('style-inputs-ready');`,
     MAP_CONSTRUCTOR:`      (${hook})('webgl-constructor');\n`,
     CONSTRUCTOR_END:`      (${hook})('constructor-return');\n`,
     MAP_EVENTS:`  for(const n of ['styledataloading','style.load','renderstart','render','load','idle','sourcedata','sourcedataloading'])map.on(n,e=>{const k=e.sourceId||'';if(k&&!['railway','stations','stationsLow','stationsMed','openmaptiles'].includes(k))return;if((e.type==='render'||e.type==='renderstart')&&globalThis.__atlasAdmission.filter(x=>x[1]===e.type).length>=8)return;(${hook})(e.type,k,e.sourceDataType??e.dataType);});\n`,
     STYLE_CALLBACK:`\n    (${hook})('style-callback');`,
     READY_STAMP:`    (${hook})('apply-settings-start');\n`,
     CANVAS_MOUNT:`    (${hook})('canvas-mount');\n`,
     PROTOCOL_RAIL:`\n    (${hook})('rail-protocol',params.url,params.type);`,
     PROTOCOL_STATION:`    (${hook})('station-protocol',params.url,params.type);\n`,
     STATION_ADAPTER:`    (${hook})('station-adapter',url,lang);\n`,
     POOL_POLICY:`    (${hook})('provider-routing',requestURL,metadata?'local-metadata':priority);\n`,
     POOL_REQUEST:`    (${hook})('pool-request',url,{priority,active:running,originActive:origins.get(new URL(url).origin)||0});\n`,
     POOL_SEND:`\n    (${hook})('pool-send',entry.url,{priority:entry.priority,active:running,originActive:origins.get(entry.origin)||0});`,
     POOL_BYTES:`      (${hook})('pool-bytes',entry.url,value.byteLength);\n`,
   })[stage];
   for(const [path,marks] of Object.entries(modules)){
     let body=await readFile('styles'+path,'utf8');
     if(path==='/app.mjs') {
       const site="    gl.getExtension('WEBGL_lose_context')?.loseContext();";
       assert.equal(body.split(site).length,2);
       const stamp=`(${hook})('preflight-release', '', null)`;
       const event=`gl.canvas.addEventListener('webglcontextlost',()=> (${hook})('preflight-context-lost','',null),{once:true});`;
       if(arm==='hold-probe') {
         body=body.replace(site,`    const ext=gl.getExtension('WEBGL_lose_context');
         ${event}
         window.__atlasHeldPreflight={release:()=>{${stamp}; ext?.loseContext();}};`);
       } else {
         body=body.replace(site,`    ${event} ${stamp};
${site}`);
       }
     }
     if(path==='/app.mjs' && arm==='constructor-only'){
       const site='let useFlat = stagedFlatEntry && (explicitFlat || !webglAvailable());';
       assert.equal(body.split(site).length,2);
       body=body.replace(site,'let useFlat = stagedFlatEntry && explicitFlat;');
     }
     if (path==='/vendor/tile-labels.js' && arm==='guarded') {
       // Diagnostic only. Admit one waiting visible-class station when one can
       // use the next free origin slot, two rail transports are already active,
       // and no station transport is active. Do not reserve an idle slot.
       const site='d.sort((w,T)=>p(w)-p(T)||w.order-T.order);';
       assert.equal(body.split(site).length,2);
       const code=String.raw`const __atlasLayer=e=>new URL(e.url).pathname.split('/')[1]?.split(',')[0]??'';
       const __atlasRail=e=>e.priority===-1&&(__atlasLayer(e)==='railway_line_high'||__atlasLayer(e).endsWith('_railway_line_low'));
       const __atlasStation=e=>e.priority===0&&['standard_railway_text_stations','standard_railway_text_stations_med','standard_railway_text_stations_low'].includes(__atlasLayer(e));
       const __atlasActive=[...u.values()].filter(e=>e.running);
       const __atlasBetter=new Map();
       for(const e of d)
         if(__atlasStation(e)&&!__atlasBetter.has(e.origin)&&Math.max(e.ready,c.get(e.origin)||0)<=y
            &&(l.get(e.origin)||0)<n&&__atlasActive.filter(q=>q.origin===e.origin&&__atlasRail(q)).length>=2
            &&!__atlasActive.some(q=>q.origin===e.origin&&__atlasStation(q)))
           __atlasBetter.set(e.origin,e);
       const __atlasEligibleAged=d.some(e=>p(e)<e.priority&&Math.max(e.ready,c.get(e.origin)||0)<=y
         &&(l.get(e.origin)||0)<n);
       const __atlasRank=e=>!__atlasEligibleAged&&__atlasBetter.get(e.origin)===e?Math.min(-1.5,p(e)):p(e);
       d.sort((w,T)=>__atlasRank(w)-__atlasRank(T)||w.order-T.order);`;
       body=body.replace(site,code);
     }
     for(const [site,key] of marks){
       assert.equal(body.split(site).length,2,path+key);
       body=body.replace(site, (key===' BUNDLE_SEND'?site.replace('try{',insert(key.trim())+'try{'):[' AFTER_STYLE_READY',' BUNDLE_STATION',' BUNDLE_RAIL',' BUNDLE_REQUEST',' STYLE_CALLBACK'].includes(key)?site+insert(key.trim()):insert(key.trim())+site));
     }
     await page.route(u=>u.href.startsWith(base)&&u.pathname===path,r=>r.fulfill({contentType:'text/javascript',body}));
   }
  }
  if(arm==='lazy3d'){
    const path='/terrain-3d.mjs';
    let data=await readFile('styles'+path,'utf8');
    const eager=`  if (createWorker && typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    try { worker = paintWorker(createWorker); } catch { worker = null; }
  }`;
    const gate='    if (worker && !worker.failed) {';
    assert.equal(data.split(eager).length,2); assert.equal(data.split(gate).length,2);
    data=data.replace(eager,'  let attempted = false;').replace(gate,`    if (!attempted) {
        attempted = true;
        if (createWorker && typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
          try { worker = paintWorker(createWorker); } catch { worker = null; }
        }
      }
`+gate);
    await page.route(u=>u.href.startsWith(base)&&u.pathname===path,r=>r.fulfill({contentType:'text/javascript',body:data}));
  }
  if(arm==='scope'){
    const vendor='/vendor/maplibre-gl-5.24.0-atlas.10.js';
    const original=await readFile('styles'+vendor,'utf8');
    const site='style:this.serialize(),value:o,styleSpec:t.x},a)))';
    assert.equal(original.split(site).length,2);
    // Offline renderer experiment, not a release: keep the stock validator
    // and its error path. Ref/other operations still use the original context.
    const changed=original.replace(site,'style:e===t.F.layer&&a?.arrayIndex===-1&&o&&typeof o==="object"&&!("ref"in o)?{...this.stylesheet,sources:{[o.source]:this.tileManagers[o.source]?.serialize()}}:this.serialize(),value:o,styleSpec:t.x},a)))');
    const hash=createHash('sha256').update(changed).digest('hex');
    const controls=(await readFile('styles/map-controls.mjs','utf8')).replace('bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86',hash);
    await page.route(u=>u.href.startsWith(base)&&u.pathname===vendor,r=>r.fulfill({contentType:'text/javascript',body:changed}));
    await page.route(u=>u.href.startsWith(base)&&u.pathname==='/map-controls.mjs',r=>r.fulfill({contentType:'text/javascript',body:controls}));
  }
  if(process.env.ATLAS_DRAW_SPANS==='1') {
    const source=await readFile('styles/app.mjs','utf8');
    const old='try { drawing.install(); measuring.install(); }';
    assert.equal(source.split(old).length,2);
    const tagged=source.replace(old,`try {
      const style=map.style, orig=style.serialize; let reads=0;
      style.serialize=function(...args){ reads++;return orig.apply(this,args); };
      const a=performance.now(); drawing.install();
      const b=performance.now(); measuring.install(); const c=performance.now();
      (window.__atlasDrawingSpans??=[]).push({begin:a,drawEnd:b,measureEnd:c,reads});style.serialize=orig;
    }`);
    await page.route(u=>u.href.startsWith(base)&&u.pathname==='/app.mjs',r=>r.fulfill({contentType:'text/javascript',body:tagged}));
  }
  await page.route('**/fixture-unneeded/**', r=>r.fulfill({status:204}));
  page.on('pageerror',e=>errors.push(e.message));
  const probe=engine==='chromium'?await browser.newBrowserCDPSession():null;
  const gpu=probe?((await probe.send('SystemInfo.getInfo')).gpu):null;await probe?.detach();
  const trace=process.env.ATLAS_TRACE==='1'&&engine==='chromium'?await ctx.newCDPSession(page):null;
  const categories='devtools.timeline,disabled-by-default-devtools.timeline.frame,blink.user_timing,toplevel,loading,v8.execute,viz,cc'+(process.env.ATLAS_NO_TRACE_SCREEN==='1'?'':',disabled-by-default-devtools.screenshot');
  if(trace && process.env.ATLAS_CPU_THROTTLE)await trace.send('Emulation.setCPUThrottlingRate',{rate:Number(process.env.ATLAS_CPU_THROTTLE)});
  if(trace)await trace.send('Tracing.start',{categories,options:'record-until-full',transferMode:'ReturnAsStream'});
  const cpu=process.env.ATLAS_CPU==='1'&&engine==='chromium'?await ctx.newCDPSession(page):null;
  if(cpu){await cpu.send('Profiler.enable');await cpu.send('Profiler.setSamplingInterval',{interval:1000});await cpu.send('Profiler.start');}

  await page.route('https://openrailwaymap.app/**',async route=>{
    const u=new URL(route.request().url()),m=/^\/([a-z_,]+)\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/.exec(u.pathname);
    if(!m)return route.fulfill({status:404,body:''});
    const sentPhase=phase, t=performance.now(), data=await bytesFor(m[1],+m[2],+m[3],+m[4],blank,density);
    await wait(m[1].startsWith('railway_line_high')?Number(process.env.ATLAS_RAIL_MS??15):15);
    ledger.push([sentPhase,u.pathname,u.search,+(t-started).toFixed(2),+(performance.now()-started).toFixed(2),data.length]);
    return route.fulfill({contentType:'application/x-protobuf',headers:{'access-control-allow-origin':'*'},body:data});
  });
  const witness=async()=>page.evaluate(async()=>{
    const s=window.__profile, app=await import(document.querySelector('script[type="module"]').src), map=app.map;
    let web=null;
    if(map?.queryRenderedFeatures&&map?.getLayer){
      const layers=['infrastructure-tracks','station-stations-dots'].filter(x=>map.getLayer(x));
      const selected=layers.length?map.queryRenderedFeatures({layers}):[];
      const names=map.getStyle().layers.filter(l=>l.type==='symbol'&&l.id.includes('station')&&l.layout?.['text-field']).map(l=>l.id);
      const labels=names.length?map.queryRenderedFeatures({layers:names}).map(f=>[f.layer.id,f.properties.name]).filter(([,name])=>/[\u1800-\u18AF]/.test(name)):[];
      web={labels,rail:selected.filter(f=>f.layer.id==='infrastructure-tracks').length,station:selected.filter(f=>f.layer.id==='station-stations-dots').length,
        tokyo:selected.some(f=>String(f.properties.id).includes('97002')),zoom:map.getZoom(),centre:map.getCenter(),isMoving:map.isMoving(),tilesLoaded:map.areTilesLoaded()};
    }
    return {now:performance.now(),fragment:location.hash,web,flat:s.submits.at(-1),frameCount:s.frames.length,ready:document.body.dataset.mapReady,
      canvases:[...document.querySelectorAll('#map canvas')].map(c=>({name:c.className, width:c.width, height:c.height, clientWidth:c.clientWidth, clientHeight:c.clientHeight})),saved:Object.entries(localStorage).filter(([k])=>/atlas.*view/.test(k)),inspector:!document.querySelector('#details').hidden};
  });
  const prep=process.env.ATLAS_PREP??'blank';
  if(prep==='same-origin')await page.goto(base+'__blank-harness',{waitUntil:'load'});
  else if(prep==='data')await page.goto('data:text/html,<!doctype html><title>Fixture priming</title><link rel="icon" href="data:,">',{waitUntil:'load'});
  await page.waitForTimeout(250); // identical pre-navigation settling interval
  const url=base+'?mode=infrastructure&language=en&relief=0&inactive=0&transport=0&destinations=0&constraints=0&trackCounts='+Number(arm==='on')+'#15.15/'+centre[1]+'/'+centre[0];
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.evaluate(()=>performance.mark('atlas-profile:domcontentloaded-seen'));
  const milestones=[];
  let begin=0;
  const checkpoint=async(name,{until=true,screenNow=screen,minFlat=begin,expected=null}={})=>{
    const w=Date.now(), seen=[];
    do{seen.push(await witness());const a=seen.at(-1);
      const zoom=a.web?.zoom??JSON.parse(a.saved.find(([k])=>k==='atlas_view')?.[1]??'{}').z;
      if(!until||(expected===null||Math.abs(zoom-expected)<.01)&&(a.web?.rail&&a.web?.station&&(!process.env.ATLAS_REQUIRE_LABEL||a.web.labels.length)||
         a.flat?.rail&&a.flat?.station&&a.flat?.t>=minFlat))break;
      await wait(35);
    }while(Date.now()-w<4200);
    await page.waitForTimeout(340);const settled=await witness();
    milestones.push({name,begin,first:seen.at(-1),polls:seen.length,settled});
    if(screenNow)await page.locator(canvas?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas').screenshot({path:out+'/'+mode+'-'+sample+'-'+name+'.png',timeout:5000});
  };
  if(blank){await page.locator(canvas?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas').waitFor({state:'visible',timeout:15000});await wait(1200);}
  await checkpoint('cold',{until:!blank&&!process.env.MASK}); if(process.env.MASK)await wait(1450);
  if(process.env.ATLAS_COLD_ONLY!=='1'){
   const mark=async value=>{phase=value;begin=await page.evaluate(phase=>performance.mark('atlas-profile:'+phase).startTime,value);};
   const drag=async(from,to,steps)=>{await page.mouse.move(...from);await page.mouse.down();await page.mouse.move(...to,{steps});await page.waitForTimeout(240);await page.mouse.up();};
   await page.waitForTimeout(230);
   const start=[510,400],end=[660,295];
   await mark('pan-out');await drag(start,end,10);
   await page.waitForTimeout(800);await checkpoint('pan-out',{until:false});
   await mark('pan-return');await drag(end,start,10);
   await page.waitForTimeout(800);await checkpoint('pan-return',{until:false});
   await page.mouse.move(735,410);await mark('wheel-zoom');
   await page.mouse.wheel(0,-130);await page.waitForTimeout(800);await checkpoint('wheel-zoom',{until:false});
   await mark('threshold-up');
   await page.locator('#map button.maplibregl-ctrl-zoom-in').click();
   await page.waitForTimeout(950);await checkpoint('threshold-up',{until:false});
   await mark('threshold-back');
   await page.locator('#map button.maplibregl-ctrl-zoom-out').click();
   await page.waitForTimeout(950);await checkpoint('threshold-back',{until:false});
  }
  if(process.env.ATLAS_STYLE_CYCLE==='1') {
    const settle=async(name,mode=null)=>{
      phase=name;
      await page.waitForFunction(async ({mode,wantLabels})=>{
        const {map}=await import(document.querySelector('script[type="module"]').src);
        if(!map?.getStyle||!map.isStyleLoaded()||!map.areTilesLoaded())return false;
        if(mode&&document.querySelector('[data-mode="'+mode+'"]')?.getAttribute('aria-pressed')!=='true')return false;
        const labels=map.getStyle().layers.filter(l=>l.type==='symbol'&&l.id.includes('station')&&l.layout?.['text-field']).map(l=>l.id);
        return !wantLabels||labels.length>0&&map.queryRenderedFeatures({layers:labels}).some(f=>/[\u1800-\u18AF]/.test(f.properties.name));
      },{mode,wantLabels:!process.env.ATLAS_LABEL_OFF},{timeout:12000});
      await checkpoint(name,{until:false});
    };
    assert.ok(fontSlices.length===1,'first fixture font generation must be pending');
    await wait(Math.max(0,fontSlices[0].start+9000-performance.now()));
    assert.equal(fontSlices[0].finished,undefined,'witness must precede the font response');
    phase='font-pending';await checkpoint('font-pending',{until:false});
    assert.equal(fontSlices[0].finished,undefined,'pixel witness must precede the font response');
    const pending=milestones.at(-1).settled.web;
    assert.ok(pending?.rail&&pending?.station,'font wait must not suppress the geometry');
    await wait(Math.max(0,fontSlices[0].start+11750-performance.now()));
    phase='font-arriving';
    const until=performance.now()+9000;
    while(!kernelLog.some(g=>g[0]==='generate'&&g[4]===134281)&&performance.now()<until)await wait(40);
    assert.ok(kernelLog.some(g=>g[0]==='generate'&&g[4]===134281),'expect correct-font range to be generated after onLoad invalidation');
    await settle('stable-infrastructure','infrastructure');
    if(!await page.locator('[data-mode="speed"]').isVisible()) await page.locator('#controls-open').click();
    // Observe actual style identity, not just an updated mode button.
    const saveStyle=()=>page.evaluate(async()=>{
      const {map}=await import(document.querySelector('script[type="module"]').src);
      window.__atlasPreviousStyle=map.style;
    });
    const changedStyle=()=>page.waitForFunction(async()=>{
      const {map}=await import(document.querySelector('script[type="module"]').src);
      return window.__atlasPreviousStyle!==map.style;
    },null,{timeout:12000});
    await saveStyle();
    phase='speed';await page.locator('[data-mode="speed"]').click();await changedStyle();await settle('speed','speed');
    await saveStyle();
    phase='infrastructure-return';await page.locator('[data-mode="infrastructure"]').click();await changedStyle();await settle('infrastructure-return','infrastructure');
  }
  let overlay;
  if(process.env.ATLAS_OVERLAY==='1') {
    const drawing=page.locator('button.atlas-ctrl[title="Drawing tools"]');
    await drawing.click();await page.locator('[data-draw="line"]').click();
    for(const xy of [[410,285],[515,273],[575,300]])await page.mouse.click(...xy);
    await page.locator('#draw-finish').click();
    const getMapData=()=>page.evaluate(async()=>{
      const {map}=await import(document.querySelector('script[type="module"]').src);
      const visible=ids=>map.queryRenderedFeatures({layers:ids}).map(f=>f.layer.id);
      return {drawingData:map.getSource('atlas-drawing').serialize().data,
        measureData:map.getSource('atlas-measure').serialize().data,
        drawingVisible:visible(['drawing-line']),measureVisible:visible(['measure-line','measure-points']),
        layerOrder:map.getLayersOrder().filter(x=>/^(drawing-|measure-)/.test(x))};
    });
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#draw-save').click()]);
    const savedPath=out+'/saved-'+arm+'.geojson';await download.saveAs(savedPath);
    const saved=JSON.parse(await readFile(savedPath,'utf8'));
    assert.equal(saved.features[0].geometry.coordinates.length,3);
    await page.locator('#draw-close').click();
    await page.locator('button.atlas-ctrl[title="Measure"]').click();
    for(const xy of [[410,335],[515,328],[578,349]])await page.mouse.click(...xy);
    const waitOverlay=()=>page.waitForFunction(async()=>{
      const {map}=await import(document.querySelector('script[type="module"]').src);
      if(!map.getLayer('drawing-line')||!map.getLayer('measure-line'))return false;
      const layers=map.queryRenderedFeatures({layers:['drawing-line','measure-line']}).map(f=>f.layer.id);
      return layers.includes('drawing-line')&&layers.includes('measure-line');
    },null,{timeout:8000});
    await waitOverlay();const before=await getMapData();
    const text=(await page.locator('#measure-status').textContent()).trim();
    await page.evaluate(async()=>{
      const {map}=await import(document.querySelector('script[type="module"]').src);
      window.__oldAtlasStyle=map.style;
    });
    await page.locator('[data-mode="speed"]').click();
    await page.waitForFunction(async()=>{
      const {map}=await import(document.querySelector('script[type="module"]').src);
      return map.style!==window.__oldAtlasStyle&&map.isStyleLoaded();
    },null,{timeout:10000});
    await waitOverlay();const after=await getMapData();
    assert.deepEqual(after.drawingData,before.drawingData);
    assert.deepEqual(after.measureData,before.measureData);
    assert.deepEqual(after.layerOrder,before.layerOrder);
    const afterText=(await page.locator('#measure-status').textContent()).trim();
    assert.equal(afterText,text);
    overlay={before,after,text,afterText,saved};
  }
  const layers=null; if(false)await page.evaluate(async()=>{
   if(!globalThis.maplibregl)return null;
   const {map}=await import(document.querySelector('script[type="module"]').src);
   if(!map?.getLayersOrder)return null;
   const selected=map.getLayersOrder().filter(id=>/^(drawing-|measure-)/.test(id));
   const signature=selected.map(id=>map.getLayer(id).serialize());
   const messages=[];const onError=e=>messages.push(e.error.message);
   map.on('error',onError);
   map.addLayer({id:'fixture-invalid-missing-source',type:'line',source:'nonexistent-tile-fixture'});
   map.addLayer({id:'fixture-invalid-paint',type:'line',source:'atlas-drawing',paint:{'line-width':'not-a-number'}});
   map.off('error',onError);
   return {selected,signature,messages,invalidInstalled:!!(map.getLayer('fixture-invalid-missing-source')||map.getLayer('fixture-invalid-paint'))};
  });
  if(arm==='hold-probe') {
    await page.evaluate(()=>{const probe=window.__atlasHeldPreflight; if(!probe) throw new Error('Preflight context was not retained'); probe.release(); delete window.__atlasHeldPreflight;});
    await wait(250);
  }
  if (process.env.ATLAS_NO_GPU==='1') await wait(1000);
  const observation=await page.evaluate(()=>({finalHash:location.hash,canvasModeNote:document.querySelector('#canvas-mode-note')?.textContent?.trim(),trace:window.__profile,admission:window.__atlasAdmission??[],drawSpans:window.__atlasDrawingSpans??[],navigation:performance.getEntriesByType('navigation').map(e=>e.toJSON()),resources:performance.getEntriesByType('resource').map(e=>e.toJSON()),details:document.querySelector('#detail-content').innerText.slice(0,300),object:[...document.querySelectorAll('#detail-content a')].find(a=>a.hostname==='www.openstreetmap.org')?.getAttribute('href')}));
  if(trace){
   const end=new Promise(resolve=>trace.once('Tracing.tracingComplete',resolve));
   await trace.send('Tracing.end');
   const {stream}=await end;
   const tracePath=out+'/timeline-'+sample+'-'+mode+'.json';
   await writeFile(tracePath,'');let chunk;
   do {
     chunk=await trace.send('IO.read',{handle:stream,size:1048576});
     await appendFile(tracePath,chunk.base64Encoded?Buffer.from(chunk.data,'base64'):chunk.data);
   }while(!chunk.eof);
   await trace.send('IO.close',{handle:stream});
  }
  if(cpu)await writeFile(out+'/cpu-'+sample+'-'+mode+'.json',JSON.stringify((await cpu.send('Profiler.stop')).profile));
  await writeFile(out+'/sample-'+engine+'-'+sample+'-'+mode+(blank?'-blank':'')+'.json',JSON.stringify({mode,arm,engine,browser:browser.version(),kernelLog,glyphLedger,fontSlices,screen,gpu,deviceScaleFactor:Number(process.env.ATLAS_SCALE_FACTOR??1),fixture:manifest.generation,density,blank,centre,prep,started,ledger,errors,milestones,layers,overlay,observation}));
  console.log(JSON.stringify({sample,mode,density,engine,blank,errors,counts:ledger.length,milestones:milestones.map(m=>[m.name,m.first.now,m.settled.web?.rail,m.settled.web?.station,m.settled.flat?.rail,m.settled.flat?.station,m.settled.fragment]),details:observation.details}));
 }catch(error){console.error(mode,sample,error.stack);process.exitCode=1;}finally{await ctx.close();}
}
await browser.close();await new Promise(r=>server.close(r));

