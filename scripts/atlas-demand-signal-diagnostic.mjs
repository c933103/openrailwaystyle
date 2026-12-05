import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import geojsonvt from 'geojson-vt';
import {launchBrowser} from './browser.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
import {createPreviewServer} from './serve.mjs';
const css=(x,y)=>[139.7671+x,35.6812+y], anchor=css(0,0);
const rails=[{type:'Feature',geometry:{type:'LineString',coordinates:[css(-.25,-.06),anchor,css(.55,.06)]},properties:{osm_id:12345678,feature:'rail',state:'present',railway:'rail',usage:'main'}}];
const stations=[{type:'Feature',geometry:{type:'Point',coordinates:anchor},properties:{osm_id:23456789,feature:'station',state:'present',railway:'station',name:'Fixture Tokyo',station:'train',station_size:'large'}}];
for(let i=0;i<1400;i++){
  const x=(i%56-28)*.0053+.0007,y=(Math.floor(i/56)-12)*.0063+.0009;
  const coordinates=Array.from({length:24},(_,j)=>css(x+j*.00032,y+Math.sin(j*.81+i)*.00042));
  rails.push({type:'Feature',geometry:{type:'LineString',coordinates},properties:{osm_id:40000000+i,name:'Fixture Track '+i,feature:'rail',state:'present',railway:'rail',usage:'main'}});
  if(process.env.ATLAS_SPARSE_STATIONS!=='1'&&i%13===0&&Math.hypot(x,y)>.014)stations.push({type:'Feature',geometry:{type:'Point',coordinates:css(x,y)},properties:{osm_id:50000000+i,name:'Junction '+i,feature:'station',railway:'station',state:'present',station:'train',station_size:'small'}});
}
const tileize=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:18,extent:4096,buffer:64,tolerance:1});
for (const offset of [-.55,.55]) {
  rails.push({type:'Feature',geometry:{type:'LineString',coordinates:[css(offset-.025,0),css(offset,0),css(offset+.025,0)]},properties:{osm_id:12345678,feature:'rail',state:'present',railway:'rail',usage:'main'}});
  stations.push({type:'Feature',geometry:{type:'Point',coordinates:css(offset,0)},properties:{osm_id:23456789,feature:'station',state:'present',railway:'station',name:'Fixture Tokyo',station:'train',station_size:'large'}});
}
const matrix=process.env.ATLAS_MATRIX||'fresh';
const detail=Number(process.env.ATLAS_DETAIL||0);
const ground=Number(process.env.ATLAS_GROUND||12.3);
const atlasData={railway_line_high:tileize(rails),standard_railway_text_stations:tileize(stations),railway_signals:tileize([{type:'Feature',geometry:{type:'Point',coordinates:css(.001,-.001)},properties:{osm_id:34567890,railway:'signal',ref:'Test S'}}])};
const hash=b=>createHash('sha256').update(b).digest('hex');
const server=createPreviewServer();
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port+'/';
const browser=await launchBrowser({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl','--ignore-gpu-blocklist'],executablePath:process.env.ATLAS_CHROMIUM_PATH});
const url=base+'?mode=infrastructure&language=en&relief=0&inactive=0&transport=0&destinations=0&constraints=0&trackCounts='+Number(process.env.ATLAS_TRACK_COUNTS!=='0')+'&detail='+detail+'#'+(ground+detail)+'/35.6812/139.7671';
console.log(JSON.stringify({build:'aa8409ee81b37f35a273cacb5fffff6ea5464be0',vendor:hash(await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.5.js')),style:hash(await readFile('styles/world.style.json')),fixtures:{rails:rails.length,stations:stations.length},browser:browser.version(),viewport:[Number(process.env.ATLAS_W??900),Number(process.env.ATLAS_H??700)],dpr:1,detail,ground,matrix,trackCounts:process.env.ATLAS_TRACK_COUNTS!=='0'}));
const imposedMs=300;
const wait=(ms)=>new Promise(r=>setTimeout(r,ms));
const delaySource=/^https:\/\/openrailwaymap\.app\//;
const trials=Number(process.env.ATLAS_TRIALS??2);
const fixedDelay=Number(process.env.ATLAS_RETURN_MS??0);
try {
for(const flat of process.env.ATLAS_CANVAS_ONLY==='1'?[true]:[false,true]){
  const ctx=await browser.newContext({viewport:{width:Number(process.env.ATLAS_W??900),height:Number(process.env.ATLAS_H??700)},deviceScaleFactor:1,reducedMotion:'reduce',serviceWorkers:'block'});
  const requests=[];const lifecycle=new Map();let last=0;let phase='initial';
  await installEmptyMapProviders(ctx,base);
  await ctx.route('https://openrailwaymap.app/**',async rt=>{
    const u=new URL(rt.request().url()),payload=ormVectorFixture(u.pathname,atlasData,undefined,{emptyLayers:true});
    const record={path:u.pathname+u.search,bytes:payload?.body?.byteLength??0,phase,issued:Date.now(),result:'pending'};
    requests.push(record);
    lifecycle.set(rt.request(),record);last=Date.now();
    if(phase!=='initial')await wait(imposedMs);
    try {await rt.fulfill(payload??{status:404,body:''});}
    catch(e){record.routeError=String(e).split('\n')[0];}
  });
  await ctx.addInitScript(flat=>{
    if(flat)localStorage.setItem('atlas_disable_webgl','1');
    window.metrics={frames:[],long:[],labelTime:null,strokes:0,draws:0,frameRail:false,frameLabel:false,signalFills:0};
    if(PerformanceObserver.supportedEntryTypes.includes('longtask'))new PerformanceObserver(list=>{for(const e of list.getEntries())if(metrics.long.length<500)metrics.long.push([e.startTime,e.duration]);}).observe({type:'longtask',buffered:true});
    const c=CanvasRenderingContext2D.prototype, fill=c.fillText,stroke=c.stroke,clear=c.clearRect;
    const own=t=>t.canvas.matches('canvas.atlas-flat-preview');
    const originalFill=c.fill;
    c.fill=function(...a){ if(own(this)&&this.fillStyle==='#765484')metrics.signalFills++;return originalFill.apply(this,a); };
    c.clearRect=function(...a){ if(own(this)){metrics.draws++;metrics.frameRail=false;metrics.frameLabel=false;}return clear.apply(this,a); };
    c.stroke=function(...a){ if(own(this)){metrics.strokes++;if(this.strokeStyle==='#2356b6')metrics.frameRail=true;}return stroke.apply(this,a); };
    c.fillText=function(label,...a){ if(own(this)&&label==='Fixture Tokyo'){metrics.labelTime??=performance.now();metrics.frameLabel=true;}return fill.call(this,label,...a); };
    const loop=t=>{if(metrics.frames.length<18000)metrics.frames.push(t);requestAnimationFrame(loop);};requestAnimationFrame(loop);
  },flat);
  const p=await ctx.newPage(),errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('requestfinished',req=>{if(delaySource.test(req.url())){const o=lifecycle.get(req);if(o){o.result='finished';o.completed=Date.now();}}});
  p.on('requestfailed',req=>{if(delaySource.test(req.url())){const o=lifecycle.get(req);if(o){o.result='failed';o.failure=req.failure()?.errorText??'unknown';o.completed=Date.now();}}});
  let begin;
  try{
  begin=Date.now();
  await p.goto(url,{waitUntil:'domcontentloaded',timeout:20000});
  await p.waitForSelector(flat?'canvas.atlas-flat-preview':'canvas.maplibregl-canvas',{timeout:18000});
  if(!flat){await p.evaluate(async()=>{window.fmap=(await import(document.querySelector('script[type=module]').src)).map;});}
  await p.waitForFunction(flat=> flat? metrics.labelTime!=null: fmap?.loaded()&&fmap.queryRenderedFeatures().some(f=>/Fixture Tokyo/.test(f.properties.name||'')),flat,{timeout:20000});
  async function snap(){
    return p.evaluate(flat=>{
      const ids=flat?[]:fmap.queryRenderedFeatures().map(f=>[f.layer.id,f.properties.osm_id,f.properties.name]);
      return {at:performance.now(),raf:metrics.frames,strokes:metrics.strokes,draws:metrics.draws,labelTime:metrics.labelTime,
        labels:flat?+metrics.frameLabel:ids.filter(f=>f[2]==='Fixture Tokyo').length, rails:flat?+metrics.frameRail:ids.filter(f=>+f[1]===12345678).length,camera:flat?document.querySelector('.atlas-flat-readout')?.textContent:[fmap.getZoom(),fmap.getCenter().lng],
        ready:flat?document.querySelector('#map-status')?.textContent:fmap.areTilesLoaded()};
    },flat);
  }
  const initialFirstUsefulCheckMs=Math.round(await p.evaluate(()=>performance.now()));
  const waitQuiet=async()=>{const start=Date.now(),end=start+5000;do {await new Promise(r=>setTimeout(r,100));} while((Date.now()-last<450||Date.now()-start<650)&&Date.now()<end);};
  await waitQuiet();
  const initial=await snap();
  const timings=await p.evaluate(()=>({resources:performance.getEntriesByType('resource').map(x=>({path:new URL(x.name,location).pathname,origin:new URL(x.name,location).origin,transfer:x.transferSize,encoded:x.encodedBodySize,decoded:x.decodedBodySize,start:x.startTime,end:x.responseEnd})),long:metrics.long}));
  const origin=new URL(base).origin, local=timings.resources.filter(x=>x.origin===origin);
  const summary={count:local.length,reportedTransfer:local.reduce((n,x)=>n+x.transfer,0),reportedDecoded:local.reduce((n,x)=>n+x.decoded,0),style:local.find(x=>x.path==='/world.style.json')};
  const initStarted=requests.filter(x=>x.phase==='initial');
  console.log(JSON.stringify({renderer:flat?'Canvas':'WebGL',stage:'cold',initialFirstUsefulCheckMs,observedSettledMs:Math.round(initial.at),labels:initial.labels,rails:initial.rails,draws:initial.draws,strokes:initial.strokes,firstCanvasMarkerLabelMs:initial.labelTime,longTaskCount:timings.long.length,maxLongTaskMs:Math.max(0,...timings.long.map(x=>x[1])),firstPartyResourceTiming:summary,fixtureRequests:initStarted.length,fixtureFinishedBytes:initStarted.filter(x=>x.result==='finished').reduce((n,x)=>n+x.bytes,0),warmHTTP:'not measured; fixture interception disables cache'}));
  assert.ok(initial.labels>0&&initial.rails>0,'cold baseline landmark missing');
  console.log(JSON.stringify({renderer:flat?'Canvas':'WebGL',stage:'cold-physical-reads',detail,camera:initial.camera,ready:initial.ready,requestDetails:initStarted.map((q,i)=>({i,path:q.path,bytes:q.bytes,result:q.result,failure:q.failure??null,elapsed:q.issued-initStarted[0].issued,end:q.completed==null?null:q.completed-initStarted[0].issued}))}));
  const signal=await p.evaluate(flat=>flat?metrics.signalFills:fmap.queryRenderedFeatures().filter(f=>f.layer.id==='infrastructure-signal-points'&&+f.properties.osm_id===34567890).length,flat);
  console.log(JSON.stringify({stage:'synthetic-signal',renderer:flat?'Canvas':'WebGL',ground,detail,signalVisible:signal>0,observations:signal,requests:initStarted.filter(q=>q.path.includes('railway_signals/')).length,station:initial.labels>0,rail:initial.rails>0}));
  if(process.env.ATLAS_COLD_ONLY==='1')continue;
  function setCamera(z,lon) {
    return p.evaluate(({z,lon,detail})=>{const star=performance.now();location.hash='#'+(z+detail)+'/35.6812/'+lon;return star;},{z,lon,detail});
  }
  function atReturn(s, target) {
    return flat ? s.camera?.includes(target.toFixed(5))&&s.camera?.includes('zoom '+(12.3+detail).toFixed(1))
      : Math.abs(s.camera[0]-(12.3+detail))<.01&&Math.abs(s.camera[1]-target)<.001;
  }
  if(matrix==='steady'){
    for(const [name,z,lon] of [
      ['fractional-up',12.55,139.7671],['threshold-up',13.05,139.7671],['threshold-return',12.3,139.7671],
      ['overlap-pan',12.3,139.7831],['overlap-return',12.3,139.7671]
    ]){
      phase=name;
      const previous=requests.length, start=await setCamera(z,lon), began=Date.now();
      let firstUseful=null, quietAndUseful=false, final;
      for(;;){
        final=await snap();
        const centered=flat?final.camera?.includes(lon.toFixed(5))&&final.camera.includes('zoom '+(z+detail).toFixed(1))
          :Math.abs(final.camera[0]-(z+detail))<.01&&Math.abs(final.camera[1]-lon)<.001;
        if(centered&&final.labels>0&&final.rails>0){
          firstUseful??=Math.round(final.at-start);
          if(Date.now()-began>550&&Date.now()-last>430&&(flat||final.ready)){quietAndUseful=true;break;}
        }
        if(Date.now()-began>9000)break;
        await wait(70);
      }
      const req=requests.slice(previous), finished=req.filter(q=>q.result==='finished');
      const r=final.raf.filter(v=>v>=start), gaps=r.slice(1).map((v,i)=>v-r[i]).sort((a,b)=>a-b);
      const zooms=[...new Set(req.map(q=>q.path.match(/\/(\d+)\/\d+\/\d+(?:\.|\/|[?]|$)/)?.[1]).filter(Boolean))];
      console.log(JSON.stringify({renderer:flat?'Canvas':'WebGL',stage:name,z,lon,detail,firstUseful,quietAndUseful,settledCheckMs:Math.round(final.at-start),
        labels:final.labels,rails:final.rails,fixtureReads:req.length,fixtureFinished:finished.length,fixtureAborted:req.filter(q=>q.result==='failed').length,
        finishedBodyBytes:finished.reduce((s,q)=>s+q.bytes,0),physicalSourceZooms:zooms,draws:final.draws,
        maxRafGapMs:gaps.at(-1),p95RafGapMs:gaps[Math.floor(gaps.length*.95)]}));
      assert.ok(quietAndUseful,'matched center + rail and label did not settle at '+name);
    }
    continue;
  }
  for(let trial=0;trial<trials;trial++){
    const start=requests.length;
    const outName='out-'+trial, backName='return-'+trial;
    phase=outName;
    // Distinct outward footprints prevent trial 2 from merely replaying trial 1's cache.
    const lon=trial%2===0?139.8671:139.6671;
    const z=trial%2===0?13.05:14.05;
    const outWall=Date.now();
    const outStamp=await setCamera(z,lon);
    if(fixedDelay)await wait(Math.max(0,fixedDelay-(Date.now()-outWall)));
    const outboundDeadline=Date.now()+2000;
    while(!requests.slice(start).some(x=>x.phase===outName)&&Date.now()<outboundDeadline)await wait(10);
    const outSeen=requests.slice(start).find(x=>x.phase===outName);
    assert.ok(outSeen,'Outward camera never requested a fixture tile');
    // Requests spend 300 ms in the synthetic provider; turn around while at least one is active.
    const returnWall=Date.now();
    const outstandingAtReturn=requests.slice(start).filter(x=>x.phase===outName&&x.result==='pending').length;
    phase=backName;
    const target=trial%2===0?140.3171:139.2171;
    const returnStamp=await setCamera(12.3,target);
    let visible=null, settled=null, snoop, blankAtReturn=0;
    const ticks=[];
    const deadline=Date.now()+7500;
    do {
      snoop=await snap();
      const centered=atReturn(snoop,target), useful=centered&&snoop.labels>0&&snoop.rails>0;
      if(centered&&!useful)blankAtReturn++;
      const elapsed=Math.round(snoop.at-returnStamp);
      ticks.push([elapsed,centered,snoop.labels,snoop.rails]);
      if(useful&&visible===null)visible=elapsed;
      if(useful&&Date.now()-returnWall>=imposedMs+250&&Date.now()-last>450&&(flat||snoop.ready)){
        settled=elapsed;break;
      }
      await wait(90);
    }while(Date.now()<deadline);
    const requestZ=x=>+(x.path.match(/\/(\d+)\/\d+\/\d+(?:\.|\/|[?]|$)/)?.[1]);
    const fresh=requests.slice(start).filter(x=>x.phase===backName&&requestZ(x)>=12&&requestZ(x)<=12+detail);
    assert.ok(fresh.length>0,'unseen target did not fetch a planned source zoom');
    const firstNewStartMs=Math.min(...fresh.map(x=>x.issued-returnWall));
    const dec=snoop.raf.filter(t=>t>outStamp).map((t,i,a)=>i?t-a[i-1]:0).slice(1).sort((a,b)=>a-b);
    const raw=requests.slice(start).map(r=>({...r,issued:r.issued-outSeen.issued,completed:r.completed==null?null:r.completed-outSeen.issued}));
    function totals(ph){
      const group=raw.filter(x=>x.phase===ph);
      return {started:group.length,finished:group.filter(x=>x.result==='finished').length,failed:group.filter(x=>x.result==='failed').length,
        pending:group.filter(x=>x.result==='pending').length,finishedBodyBytes:group.filter(x=>x.result==='finished').reduce((a,b)=>a+b.bytes,0)};
    }
    console.log(JSON.stringify({renderer:flat?'Canvas':'WebGL',trial,z,lon,target,matrix,firstNewStartMs,imposedMs,fixedDelay,outToReturnMs:Math.round(returnStamp-outStamp),
      hostOutSeenToReturnMs:returnWall-outSeen.issued,outstandingAtReturn,firstUsefulObservedMs:visible,settledObservedMs:settled,
      blankReturnSamples:blankAtReturn,maxRafGapMs:dec.at(-1)??null,p95RafGapMs:dec[Math.floor(dec.length*.95)]??null,
      outward:totals(outName),return:totals(backName),ticks,requests:raw,errors}));
    assert.ok(visible!==null&&settled!==null,'return did not visibly settle');
  }
  }catch(e){console.log(JSON.stringify({flat,failed:e.message,req:requests.length,errors}));process.exitCode=1;}
  finally{await ctx.close()}
}
}finally{await browser.close();server.close();}

