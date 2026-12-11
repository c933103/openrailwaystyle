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
const rail={type:'Feature',id:97000,properties:{id:'way-97000',feature:'rail',usage:'main',state:'present',name:'Fixture Main'},geometry:{type:'LineString',coordinates:[[-.20,-.0008],[-.040,0],[.045,0],[.20,.001]].map(([x,y])=>[centre[0]+x,centre[1]+y])}};
const stations=[-.032,0,.032].map((x,i)=>({type:'Feature',id:97001+i,properties:{id:'node-'+(97001+i),feature:'station',state:'present',name:['Fixture West','Fixture Central','Fixture East'][i]},geometry:{type:'Point',coordinates:[centre[0]+x,centre[1]]}}));
const index=features=>geojsonVt({type:'FeatureCollection',features},{maxZoom:18,indexMaxZoom:7});
const rails=index([rail]),stops=index(stations);
const indexes={railway_line_high:rails,standard_railway_text_stations:stops,standard_railway_text_stations_med:stops,standard_railway_text_stations_low:stops};
const port=createPreviewServer({root:'styles'});
const server=createServer((req,res)=>port.emit('request',req,res));
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port+'/';
const chromiumPath=process.env.CHROMIUM_EXECUTABLE;
const engine=process.env.ATLAS_ENGINE??'chromium';
const browser=await launchBrowser({engine,executablePath:engine==='firefox'?process.env.FIREFOX_EXECUTABLE:chromiumPath, ...(engine==='chromium'?{args:['--disable-background-networking']}: {})});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const bytesFor=(group,z,x,y,blank)=>ormVectorFixture('/'+[group,z,x,y].join('/'),blank?{}:indexes,undefined,{emptyLayers:true}).body;
const modes=(process.env.ATLAS_MODES??'webgl,canvas,canvas,webgl').split(',').map(v=>v.split(':'));
const screen=process.env.ATLAS_SCREEN==='1';
await writeFile(out+'/fixture.json',JSON.stringify({manifest,centre,rail,stations}));
for(const [sample,[mode,arm='on']] of modes.entries()){
 const canvas=mode==='canvas', blank=process.env.ATLAS_BLANK==='1';
 const mobile=process.env.ATLAS_DPR2==='1';
 const ctx=await browser.newContext({viewport:mobile?{width:460,height:780}:{width:960,height:640},deviceScaleFactor:mobile?2:1,hasTouch:mobile});
 const started=performance.now(), ledger=[], errors=[];let phase='cold';
 try{
  await installEmptyMapProviders(ctx,base,{firstParty:'network'});
  await ctx.addInitScript(canvas=>{
   sessionStorage.setItem('atlas_manual_projection','mercator');
   if(canvas)localStorage.setItem('atlas_disable_webgl','1');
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
  },canvas);
  const page=await ctx.newPage();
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
  const trace=process.env.ATLAS_TRACE==='1'&&engine==='chromium'?await ctx.newCDPSession(page):null;
  const categories='devtools.timeline,disabled-by-default-v8.cpu_profiler,disabled-by-default-v8.cpu_profiler.hires,blink.user_timing,toplevel,loading,v8.execute';
  if(trace)await trace.send('Tracing.start',{categories,options:'record-until-full',transferMode:'ReturnAsStream'});
  const cpu=process.env.ATLAS_CPU==='1'&&engine==='chromium'?await ctx.newCDPSession(page):null;
  if(cpu){await cpu.send('Profiler.enable');await cpu.send('Profiler.setSamplingInterval',{interval:1000});await cpu.send('Profiler.start');}

  await page.route('https://openrailwaymap.app/**',async route=>{
    const u=new URL(route.request().url()),m=/^\/([a-z_,]+)\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/.exec(u.pathname);
    if(!m)return route.fulfill({status:404,body:''});
    const sentPhase=phase, t=performance.now(), data=await bytesFor(m[1],+m[2],+m[3],+m[4],blank);
    await wait(arm==='slow'?90:15);
    ledger.push([sentPhase,u.pathname,u.search,+(t-started).toFixed(2),+(performance.now()-started).toFixed(2),data.length]);
    return route.fulfill({contentType:'application/x-protobuf',headers:{'access-control-allow-origin':'*'},body:data});
  });
  const witness=async()=>page.evaluate(async()=>{
    const s=window.__profile, app=await import(document.querySelector('script[type="module"]').src), map=app.map;
    let web=null;
    if(map?.queryRenderedFeatures&&map?.getLayer){
      const layers=['infrastructure-tracks','station-stations-dots'].filter(x=>map.getLayer(x));
      const selected=layers.length?map.queryRenderedFeatures({layers}):[];
      web={rail:selected.filter(f=>f.layer.id==='infrastructure-tracks').length,station:selected.filter(f=>f.layer.id==='station-stations-dots').length,
        tokyo:selected.some(f=>String(f.properties.id).includes('97002')),zoom:map.getZoom(),centre:map.getCenter(),isMoving:map.isMoving(),tilesLoaded:map.areTilesLoaded()};
    }
    return {now:performance.now(),fragment:location.hash,web,flat:s.submits.at(-1),frameCount:s.frames.length,ready:document.body.dataset.mapReady,
      canvases:[...document.querySelectorAll('#map canvas')].map(c=>c.className),saved:Object.entries(localStorage).filter(([k])=>/atlas.*view/.test(k)),inspector:!document.querySelector('#details').hidden};
  });
  const url=base+'?mode=infrastructure&language=en&relief=0&inactive=0&transport=0&destinations=0&constraints=0&trackCounts='+Number(arm==='on')+'#15.15/'+centre[1]+'/'+centre[0];
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.evaluate(()=>performance.mark('atlas-profile:domcontentloaded-seen'));
  const milestones=[];
  let begin=0;
  const checkpoint=async(name,{until=true,screenNow=screen,minFlat=begin,expected=null}={})=>{
    const w=Date.now(), seen=[];
    do{seen.push(await witness());const a=seen.at(-1);
      const zoom=a.web?.zoom??JSON.parse(a.saved.find(([k])=>k==='atlas_view')?.[1]??'{}').z;
      if(!until||(expected===null||Math.abs(zoom-expected)<.01)&&(a.web?.rail&&a.web?.station||
         a.flat?.rail&&a.flat?.station&&a.flat?.t>=minFlat))break;
      await wait(35);
    }while(Date.now()-w<4200);
    await page.waitForTimeout(340);const settled=await witness();
    milestones.push({name,begin,first:seen.at(-1),polls:seen.length,settled});
    if(screenNow)await page.locator(canvas?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas').screenshot({path:out+'/'+mode+'-'+sample+'-'+name+'.png',timeout:5000});
  };
  if(blank){await page.locator(canvas?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas').waitFor({state:'visible',timeout:15000});await wait(1200);}
  await checkpoint('cold',{until:!blank});
  if(!blank&&process.env.ATLAS_COLD_ONLY!=='1'){
   const mark=async value=>{phase=value;begin=await page.evaluate(phase=>performance.mark('atlas-profile:'+phase).startTime,value);};
   const wheel=async d=>{await page.mouse.move(480,320);await page.mouse.wheel(0,d);};
   const view=async(z,longitude=centre[0],latitude=centre[1])=>page.evaluate(hash=>{location.hash=hash;},'#'+z+'/'+latitude+'/'+longitude);
   await mark('fractional');await view(15.45);await checkpoint('fractional',{expected:15.45});
   await mark('threshold');await view(13.85);await checkpoint('threshold',{expected:13.85});
   await mark('restore-zoom');await view(15.15);await checkpoint('restore-zoom',{expected:15.15});
   const drag=async(from,to,steps)=>{await page.mouse.move(...from);await page.mouse.down();await page.mouse.move(...to,{steps});await page.mouse.up();};
   await mark('unseen');await view(15.15,centre[0]+.030);await checkpoint('unseen',{expected:15.15});
   await mark('exact-return');await view(15.15);await checkpoint('exact-return',{expected:15.15});
   const start=[800,470],end=[460,470];
   await mark('pan-sustained');await drag(start,end,20);await checkpoint('pan-sustained',{until:false});
   await mark('pan-return');await drag(end,start,20);await checkpoint('pan-return',{until:false});
   await mark('fast-reverse');await page.mouse.move(...start);await page.mouse.down();await page.mouse.move(...end,{steps:3});await page.mouse.move(...start,{steps:3});await page.mouse.up();await checkpoint('fast-reverse',{until:false});
   await mark('reset-centre');await view(15.15,centre[0]+0.00001);await checkpoint('reset-centre');
   await mark('inspection');await page.mouse.click(480,320);
   await page.locator('#details').waitFor({state:'visible',timeout:2500}).catch(()=>{});
   await checkpoint('inspection',{until:false});
   await mark('wheel');await wheel(-38);await checkpoint('wheel',{until:false});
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
  const layers=await page.evaluate(async()=>{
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
  const differentials=await page.evaluate(async()=>{
    if(!globalThis.maplibregl)return null;
    const {map}=await import(document.querySelector('script[type="module"]').src);
    if(!map?.getLayersOrder)return null;
    const geo={type:'FeatureCollection',features:[{type:'Feature',properties:{name:'Fixture'},geometry:{type:'LineString',coordinates:[[31.24,46.375],[31.26,46.375]]}}]};
    const point={type:'FeatureCollection',features:[{type:'Feature',properties:{name:'Fixture'},geometry:{type:'Point',coordinates:[31.25,46.375]}}]};
    map.addSource('valid-geo',{type:'geojson',data:geo});
    map.addSource('metrics-geo',{type:'geojson',data:geo,lineMetrics:true});
    map.addSource('point-geo',{type:'geojson',data:point});
    map.addSource('valid-vector',{type:'vector',tiles:[new URL('/fixture-unneeded/{z}/{x}/{y}.pbf',location.href).href]});
    const standard=(id,extra={})=>({id,type:'line',source:'valid-geo',...extra});
    const gradient=['interpolate',['linear'],['line-progress'],0,'#ff0000',1,'#0000ff'];
    const cases=[
      ['regular',standard('regular')],
      ['valid-before',standard('valid-before'),'regular'],
      ['missing-before',standard('missing-before'),'absent-fixture-layer'],
      ['duplicate-id',standard('regular')],
      ['missing-source-member',{id:'missing-source-member',type:'line'}],
      ['absent-source',standard('absent-source',{source:'no-source-with-this-name'})],
      ['invalid-line-paint',standard('invalid-line-paint',{paint:{'line-width':'wide'}})],
      ['valid-line-paint',standard('valid-line-paint',{paint:{'line-width':['to-number',['get','width'],2]}})],
      ['invalid-filter',standard('invalid-filter',{filter:['foobar',['get','name']]})],
      ['gradient-valid',standard('gradient-valid',{source:'metrics-geo',paint:{'line-gradient':gradient}})],
      ['gradient-no-metrics',standard('gradient-no-metrics',{paint:{'line-gradient':gradient}})],
      ['missing-vector-layer',standard('missing-vector-layer',{source:'valid-vector'})],
      ['valid-vector-layer',standard('valid-vector-layer',{source:'valid-vector','source-layer':'fixture-vector'})],
      ['raster-from-vector',{id:'raster-from-vector',type:'raster',source:'valid-vector'}],
      ['hillshade-from-vector',{id:'hillshade-from-vector',type:'hillshade',source:'valid-vector'}],
      ['valid-inline',standard('valid-inline',{source:{type:'geojson',data:geo}})],
      ['valid-symbol',{id:'valid-symbol',type:'symbol',source:'point-geo',layout:{'text-field':['get','name'],'text-font':['Noto Sans Bold']}}],
      ['invalid-symbol',{id:'invalid-symbol',type:'symbol',source:'point-geo',layout:{'text-size':'eight'}}],
      ['valid-custom',{id:'valid-custom',type:'custom',render(){}}],
      ['invalid-custom',{id:'invalid-custom',type:'custom'}],
      ['absent-legacy-ref',{id:'absent-legacy-ref',ref:'nonexistent-parent'}],
      ['existing-legacy-ref',{id:'existing-legacy-ref',ref:'regular'}]
    ];
    const misses=[], trace=[], style=map.style, savedSerialize=style.serialize;
    let calls=0;
    style.serialize=function(...args){calls++;return savedSerialize.apply(this,args);};
    for(const [name,layer,before] of cases){
      const start=calls, errors=[], error=e=>errors.push(e.error?.message??String(e));
      map.on('error',error);
      let thrown=null;
      try{map.addLayer(layer,before)}catch(e){thrown=e.message}
      map.off('error',error);
      const added=map.getLayer(layer.id);
      let serialized=null;
      if(added&&added.type!=='custom')serialized=added.serialize();
      trace.push({name,exists:!!added,serialized,thrown,errors,calls:calls-start});
    }
    style.serialize=savedSerialize;
    const ids=map.getLayersOrder().filter(x=>cases.some(c=>c[1].id===x));
    for(const id of ids)map.removeLayer(id);
    for(const id of ['valid-geo','metrics-geo','point-geo','valid-vector','valid-inline'])if(map.getSource(id))map.removeSource(id);
    return {trace,ids};
  });
  const observation=await page.evaluate(()=>({trace:window.__profile,drawSpans:window.__atlasDrawingSpans??[],navigation:performance.getEntriesByType('navigation').map(e=>e.toJSON()),resources:performance.getEntriesByType('resource').map(e=>e.toJSON()),details:document.querySelector('#detail-content').innerText.slice(0,300),object:[...document.querySelectorAll('#detail-content a')].find(a=>a.hostname==='www.openstreetmap.org')?.getAttribute('href')}));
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
  await writeFile(out+'/sample-'+engine+'-'+sample+'-'+mode+(blank?'-blank':'')+'.json',JSON.stringify({mode,arm,engine,browser:browser.version(),screen,fixture:manifest.generation,blank,centre,started,ledger,errors,milestones,layers,overlay,differentials,observation}));
  console.log(JSON.stringify({sample,mode,engine,blank,errors,counts:ledger.length,milestones:milestones.map(m=>[m.name,m.first.now,m.settled.web?.rail,m.settled.web?.station,m.settled.flat?.rail,m.settled.flat?.station,m.settled.fragment]),details:observation.details}));
 }catch(error){console.error(mode,sample,error.stack);process.exitCode=1;}finally{await ctx.close();}
}
await browser.close();await new Promise(r=>server.close(r));
