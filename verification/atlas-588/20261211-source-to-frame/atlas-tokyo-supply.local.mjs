import assert from 'node:assert/strict';
import {appendFile,readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {createServer} from 'node:http';
import {PMTiles} from 'pmtiles';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import vtPbf from 'vt-pbf';
import {createPreviewServer} from './serve.mjs';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
const root=process.env.ATLAS_DATA??'/tmp/atlas-1140';
const out=process.env.ATLAS_OUTPUT??root;
await mkdir(out,{recursive:true});
const manifest=JSON.parse(await readFile(root+'/'+(await readdir(root)).find(f=>f.startsWith('manifest-'))));
const archives={};
for(const [key,{file,sha256,bytes}] of Object.entries(manifest.archives)){
 const b=await readFile(root+'/'+file); assert.equal(b.length,bytes);assert.equal(createHash('sha256').update(b).digest('hex'),sha256);
 archives[key]=new PMTiles({getKey:()=>file,getBytes:async(offset,length)=>({data:Uint8Array.from(b.subarray(offset,offset+length)).buffer})});
}
const stationTile=await archives.stations.getZxy(14,14552,6451);
const stationLayer=new VectorTile(new Pbf(new Uint8Array(stationTile.data))).layers.standard_railway_text_stations;
const target=Array.from({length:stationLayer.length},(_,i)=>stationLayer.feature(i)).find(f=>f.properties.id.startsWith('node-11329319854'));
assert.ok(target);const tokyo=target.toGeoJSON(14552,6451,14).geometry.coordinates;
const trackFamilies=new Set(['railway_line_high','railway_text_km']);
const stationFamilies=new Set(['standard_railway_text_stations','standard_railway_text_stations_low','standard_railway_text_stations_med','standard_railway_grouped_station_areas']);
const port=createPreviewServer({root:process.env.ATLAS_STYLES??'styles'});
const server=createServer((req,res)=>port.emit('request',req,res));
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port+'/';
const chromiumPath=process.env.CHROMIUM_EXECUTABLE;
const engine=process.env.ATLAS_ENGINE??'chromium';
const browser=await launchBrowser({engine,executablePath:engine==='firefox'?process.env.FIREFOX_EXECUTABLE:chromiumPath, ...(engine==='chromium'?{args:['--disable-background-networking']}: {})});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const cache=new Map();
const bytesFor=(group,z,x,y,blank)=>{
 const key=[group,z,x,y,blank].join('/');
 if(!cache.has(key))cache.set(key,(async()=>{
  const groups=group.split(',');
  const raw=await Promise.all([['tracks',trackFamilies],['stations',stationFamilies]].filter(([k,ids])=>groups.some(id=>ids.has(id))&&(!process.env.ATLAS_ONLY||process.env.ATLAS_ONLY===k)).map(async ([k])=>{
    const tile=!blank&&await archives[k].getZxy(z,x,y);
    return tile?Buffer.from(tile.data):Buffer.alloc(0);
  }));
  const merged=Buffer.concat(raw);
  const found=new VectorTile(new Pbf(merged)).layers;
  const missing=Object.fromEntries(groups.filter(id=>!found[id]).map(id=>[id,{features:[]}]));
  // MVT is a sequence of protobuf field 3 (layers); concatenation retains the original layer bytes.
  const fallback=Buffer.from(vtPbf.fromGeojsonVt(missing,{version:2}));
  return Buffer.concat([merged,fallback]);
 })());
 return cache.get(key);
};
const modes=(process.env.ATLAS_MODES??'webgl,canvas,canvas,webgl').split(',').map(v=>v.split(':'));
const screen=process.env.ATLAS_SCREEN==='1';
for(const [sample,[mode,arm='on',delayGroup='none']] of modes.entries()){
 const canvas=mode==='canvas', blank=process.env.ATLAS_BLANK==='1';
 const ctx=await browser.newContext({viewport:{width:960,height:640},deviceScaleFactor:1});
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
     p.fillText=function(...v){if(f&&matches(this)&&/Tokyo|東京/.test(v[0]))f.text++;return fillText.apply(this,v);};
   }
  },canvas);
  const page=await ctx.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  const trace=process.env.ATLAS_TRACE==='1'&&engine==='chromium'?await ctx.newCDPSession(page):null;
  const categories='devtools.timeline,disabled-by-default-devtools.timeline.frame,disabled-by-default-devtools.screenshot,blink.user_timing,toplevel,loading,v8.execute,viz,cc';
  if(trace)await trace.send('Tracing.start',{categories,options:'record-until-full',transferMode:'ReturnAsStream'});
  const cpu=process.env.ATLAS_CPU==='1'&&engine==='chromium'?await ctx.newCDPSession(page):null;
  if(cpu){await cpu.send('Profiler.enable');await cpu.send('Profiler.setSamplingInterval',{interval:1000});await cpu.send('Profiler.start');}

  await page.route('https://openrailwaymap.app/**',async route=>{
    const u=new URL(route.request().url()),m=/^\/([a-z_,]+)\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/.exec(u.pathname);
    if(!m)return route.fulfill({status:404,body:''});
    const sentPhase=phase, t=performance.now(), data=await bytesFor(m[1],+m[2],+m[3],+m[4],blank);
    const family=m[1].startsWith('railway_line_high')?'rail':m[1].startsWith('standard_railway_text_stations,')?'station':'other';
    const extra=delayGroup===family?Number(process.env.ATLAS_DELAY_MS??250):0;
    await wait(15+extra);
    ledger.push([sentPhase,u.pathname,u.search,+(t-started).toFixed(2),+(performance.now()-started).toFixed(2),data.length,family,extra]);
    return route.fulfill({contentType:'application/x-protobuf',headers:{'access-control-allow-origin':'*'},body:data});
  });
  const witness=async()=>page.evaluate(async()=>{
    const s=window.__profile, app=await import(document.querySelector('script[type="module"]').src), map=app.map;
    let web=null;
    if(map?.queryRenderedFeatures&&map?.getLayer){
      const layers=['infrastructure-tracks','station-stations-dots'].filter(x=>map.getLayer(x));
      const selected=layers.length?map.queryRenderedFeatures({layers}):[];
      web={rail:selected.filter(f=>f.layer.id==='infrastructure-tracks').length,station:selected.filter(f=>f.layer.id==='station-stations-dots').length,
        tokyo:selected.some(f=>String(f.properties.id).includes('11329319854')),zoom:map.getZoom(),centre:map.getCenter(),isMoving:map.isMoving(),tilesLoaded:map.areTilesLoaded()};
    }
    return {now:performance.now(),fragment:location.hash,web,flat:s.submits.at(-1),frameCount:s.frames.length,ready:document.body.dataset.mapReady,
      canvases:[...document.querySelectorAll('#map canvas')].map(c=>c.className),saved:Object.entries(localStorage).filter(([k])=>/atlas.*view/.test(k)),inspector:!document.querySelector('#details').hidden};
  });
  const url=base+'?mode=infrastructure&language=en&relief=0&inactive=0&transport=0&destinations=0&constraints=0&trackCounts='+Number(arm==='on')+'#15.15/'+tokyo[1]+'/'+tokyo[0];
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
  await page.waitForTimeout(Number(process.env.ATLAS_DRAIN_MS??0));
  if(!blank&&process.env.ATLAS_COLD_ONLY!=='1'){
   const mark=async value=>{phase=value;begin=await page.evaluate(phase=>performance.mark('atlas-profile:'+phase).startTime,value);};
   const wheel=async d=>{await page.mouse.move(480,320);await page.mouse.wheel(0,d);};
   const view=async(z,longitude=tokyo[0],latitude=tokyo[1])=>page.evaluate(hash=>{location.hash=hash;},'#'+z+'/'+latitude+'/'+longitude);
   await mark('fractional');await view(15.45);await checkpoint('fractional',{expected:15.45});
   await mark('threshold');await view(13.85);await checkpoint('threshold',{expected:13.85});
   await mark('restore-zoom');await view(15.15);await checkpoint('restore-zoom',{expected:15.15});
   const drag=async(from,to,steps)=>{await page.mouse.move(...from);await page.mouse.down();await page.mouse.move(...to,{steps});await page.mouse.up();};
   await mark('unseen');await view(15.15,tokyo[0]+.030);await checkpoint('unseen',{expected:15.15});
   await mark('exact-return');await view(15.15);await checkpoint('exact-return',{expected:15.15});
   const start=[800,470],end=[460,470];
   await mark('pan-sustained');await drag(start,end,20);await checkpoint('pan-sustained',{until:false});
   await mark('pan-return');await drag(end,start,20);await checkpoint('pan-return',{until:false});
   await mark('fast-reverse');await page.mouse.move(...start);await page.mouse.down();await page.mouse.move(...end,{steps:3});await page.mouse.move(...start,{steps:3});await page.mouse.up();await checkpoint('fast-reverse',{until:false});
   await mark('reset-tokyo');await view(15.15,tokyo[0]+0.00001);await checkpoint('reset-tokyo');
   await mark('inspection');await page.mouse.click(480,320);
   await page.locator('#details').waitFor({state:'visible',timeout:2500}).catch(()=>{});
   await checkpoint('inspection',{until:false});
   await mark('wheel');await wheel(-38);await checkpoint('wheel',{until:false});
  }
  const observation=await page.evaluate(()=>({trace:window.__profile,navigation:performance.getEntriesByType('navigation').map(e=>e.toJSON()),stages:performance.getEntriesByType('measure').filter(e=>e.name.startsWith('atlas-stage:')).map(e=>({...e.toJSON(),detail:e.detail})),resources:performance.getEntriesByType('resource').map(e=>e.toJSON()),details:document.querySelector('#detail-content').innerText.slice(0,300),object:[...document.querySelectorAll('#detail-content a')].find(a=>a.hostname==='www.openstreetmap.org')?.getAttribute('href')}));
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
  await writeFile(out+'/sample-'+engine+'-'+sample+'-'+mode+(blank?'-blank':'')+'.json',JSON.stringify({mode,arm,delayGroup,engine,browser:browser.version(),screen,fixture:manifest.generation,blank,tokyo,started,ledger,errors,milestones,observation}));
  console.log(JSON.stringify({sample,mode,delayGroup,engine,blank,errors,counts:ledger.length,milestones:milestones.map(m=>[m.name,m.first.now,m.settled.web?.rail,m.settled.web?.station,m.settled.flat?.rail,m.settled.flat?.station,m.settled.fragment]),details:observation.details}));
 }catch(error){console.error(mode,sample,error.stack);process.exitCode=1;}finally{await ctx.close();}
}
await browser.close();await new Promise(r=>server.close(r));
