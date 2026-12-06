// Exercise the real MapLibre cache, Atlas protocol and production worker.
// All reads are from a local fixture; this check never contacts OpenRailwayMap.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import encode from 'vt-pbf';
import {launchBrowser} from './browser.mjs';

const digest=body=>createHash('sha256').update(body).digest('hex');
const packed=layers=>Buffer.from(encode.fromGeojsonVt(Object.fromEntries(
  Object.entries(layers).map(([name,features])=>[name,{features}])),{version:2,extent:4096}));
const track={type:2,tags:{id:'a',feature:'rail'},geometry:[[[-64,2000],[2048,2000],[4160,2000]]]};
const rails=packed({railway_line_high:[track,{...track,tags:{...track.tags,id:'b'},geometry:[[[-64,2008],[2048,2008],[4160,2008]]]}]});
// Keep the whole station footprint in the visible part of the 512 px tile.
// Track counting may place its label at the widest point, not the station point.
const stations=packed({
  standard_railway_text_stations:[{type:1,tags:{id:'node-1',name:'Alpha',feature:'station',station:'train'},geometry:[[2048,2000]]}],
  standard_railway_grouped_station_areas:[{type:3,tags:{id:'relation-1'},geometry:[[[1600,1900],[2600,1900],[2600,2100],[1600,2100],[1600,1900]]]}],
});
const vendor=await readFile('styles/vendor/maplibre-gl-5.24.0-atlas.5.js');
const labelBundle=process.env.ATLAS_TRACK_TEST_LABEL_BUNDLE||'styles/vendor/tile-labels.js';
const labels=await readFile(labelBundle);
const worker=await readFile('styles/vendor/track-worker.js');
const coverage=await readFile('styles/track-coverage-recovery.mjs');
const files=new Map([['/track-coverage-recovery.mjs',coverage],['/maplibre.js',vendor],['/tile-labels.js',labels],['/track-worker.js',worker]]);
const server=createServer((req,res)=>{
  if(req.url==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end(
    '<!doctype html><meta charset="utf-8"><div id="map" style="position:fixed;inset:0"></div><script src="/maplibre.js"></script>');
  if(files.has(req.url))return res.writeHead(200,{'Content-Type':'text/javascript'}).end(files.get(req.url));
  return res.writeHead(404).end();
});
let browser;
await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
try{
  browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
  const context=await browser.newContext({viewport:{width:320,height:260},deviceScaleFactor:1});
  const page=await context.newPage(), errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  await page.evaluate(async ({rails,stations})=>{
    const loaded=await import('/tile-labels.js');
    const {createTrackCoverageRecovery}=await import('/track-coverage-recovery.mjs');
    const jobs=[], requests=[], mapErrors=[], refreshes=[], incomplete=new Set();
    let phase='cold',map, time=0;
    const recovery=createTrackCoverageRecovery(()=>map,{now:()=>time,setTimer:()=>1,clearTimer(){}});
    const snapshot=uri=>uri.endsWith('/14/8192/8192');
    const countFetch=async (url,{signal})=>{
      signal.throwIfAborted();
      const parsed=new URL(url), p=parsed.pathname;
      const match=/^\/([a-z_,]+)\/14\/\d+\/\d+$/.exec(p);
      if(!match||parsed.hostname!=='openrailwaymap.app'||parsed.search)
        throw new Error('Unexpected fixture URL: '+url);
      const layers=match[1].split(','), rail=layers.includes('railway_line_high');
      if(!rail&&!layers.includes('standard_railway_text_stations'))
        throw new Error('Unexpected fixture layer '+match[1]);
      const status=phase==='cold'&&snapshot(p)&&!rail?503:200;
      requests.push({path:p,phase,status,stationCenter:snapshot(p)&&!rail});
      return new Response(status===200&&snapshot(p)?new Uint8Array(rail?rails:stations):null,{status});
    };
    maplibregl.setWorkerCount(1);
    const add={addProtocol(name,handler){maplibregl.addProtocol(name,
      name==='atlastracks'?async(p,c)=>{
        jobs.push({url:p.url,phase});
        const owner=map?.getSource('trackCounts');
        const tile=await handler(p,c);
        c.signal.throwIfAborted();
        if(tile.atlasCoverage==='retryable-partial')incomplete.add(p.url);
        else if(tile.atlasCoverage==='complete')incomplete.delete(p.url);
        recovery.observe(owner,p.url,tile.atlasCoverage);
        return tile;
      }:handler);}};
    loaded.installLabelProtocols(add,{},countFetch,{tileRetries:[]});
    const lng=x=>(x+.5)/16384*360-180;
    const center=x=>[lng(x),Math.atan(Math.sinh(Math.PI*(1-2*(8192.5/16384))))*180/Math.PI];
    map=new maplibregl.Map({container:'map',center:center(8192),zoom:14,
      // The production Atlas map uses this same cap. Pressure takes real view
      // changes, not map.refreshTiles(), a source reset, or a forced empty cache.
      maxTileCacheSize:96,fadeDuration:0,renderWorldCopies:false,attributionControl:false,
      style:{version:8,sources:{trackCounts:{type:'vector',tiles:['atlastracks://14/{x}/{y}'],minzoom:14,maxzoom:14}},
        layers:[{id:'counts',type:'circle',source:'trackCounts','source-layer':'atlas_track_counts',
          paint:{'circle-color':['case',['has','station'],'#008800','#0000dd'],'circle-radius':6}}]}});
    map.on('error',event=>mapErrors.push(String(event.error?.message||event.error)));
    const refresh=map.refreshTiles.bind(map);
    map.refreshTiles=(id,tiles)=>{
      refreshes.push({phase,keys:tiles.map(({z,x,y})=>`atlastracks://${z}/${x}/${y}`)});
      return refresh(id,tiles);
    };
    map.on('moveend',recovery.wake);
    map.on('idle',recovery.wake);
    map.on('remove',recovery.dispose);
    const state=()=>({
      refreshes:refreshes.slice(),partial:[...incomplete],

      rendered:map.getLayer('counts')?map.queryRenderedFeatures({layers:['counts']}).map(feature=>feature.properties):[],
      targetJobs:jobs.filter(job=>job.url==='atlastracks://14/8192/8192'),
      targetRequests:requests.filter(request=>request.stationCenter),
      totalRequests:requests.length,mapErrors:[...mapErrors],
    });
    window.countFixture={state,phase(value){phase=value;if(value==='retained')time=5001;},async pan(x){
      await new Promise((ok,no)=>{
        const timeout=setTimeout(()=>{map.off('idle',settled);no(new Error('No settled frame at tile '+x));},10000);
        function settled(){clearTimeout(timeout);ok();}
        map.once('idle',settled);
        map.jumpTo({center:center(x)});
      });
      return state();
    }};
  },{rails:[...rails],stations:[...stations]});
  const snapshot=()=>page.evaluate(()=>window.countFixture.state());
  let initial, retained, returned, offscreen;
  const pan=x=>page.evaluate(x=>window.countFixture.pan(x),x);
  try{
    await page.waitForFunction(()=>window.countFixture.state().rendered.some(f=>f.tracks===2));
    initial=await snapshot();
    assert.ok(initial.rendered.some(f=>f.tracks===2)&&!initial.rendered.some(f=>f.station));
    assert.deepEqual(initial.targetRequests.map(x=>x.status),[503]);
    await page.evaluate(()=>window.countFixture.phase('retained'));
    offscreen=await pan(8196);
    assert.deepEqual(offscreen.rendered,[],'the away frame is genuinely outside the failed tile');
    retained=await pan(8192);
    assert.ok(retained.rendered.some(f=>f.tracks===2),'ordinary return still renders the count layer');
    assert.equal(offscreen.refreshes.length,0,'an offscreen incomplete tile must not be refreshed');
    await page.waitForFunction(()=>window.countFixture.state().rendered.some(f=>f.station),null,{timeout:5000});
    const recovered=await snapshot();
    assert.deepEqual(recovered.rendered.map(f=>[f.tracks,f.station]),[[2,true]]);
    assert.deepEqual(recovered.targetRequests.map(x=>[x.status,x.phase]),[[503,'cold'],[200,'retained']]);
    assert.deepEqual(recovered.refreshes,[{phase:'retained',keys:['atlastracks://14/8192/8192']}]);
    await page.evaluate(()=>window.countFixture.phase('healthy'));
    await pan(8196); const warm=await pan(8192);
    assert.equal(warm.refreshes.length,1,'healthy tiles must not be refreshed');
    assert.equal(warm.targetRequests.length,2,'no healthy target fetching');
    await page.evaluate(()=>window.countFixture.phase('pressure'));
    // Preserve the existing pressure case: evict MapLibre’s view-dependent
    // cache without exhausting Atlas’s independent 64-entry result cache.
    for(let i=1;i<=32;i++)await pan(8192+4*i);
    await page.evaluate(()=>window.countFixture.phase('reentry'));
    returned=await pan(8192);
    assert.equal(returned.targetJobs.length,warm.targetJobs.length+1,'ordinary eviction must reissue the derived tile');
    assert.deepEqual(returned.targetRequests.map(x=>[x.status,x.phase]),[[503,'cold'],[200,'retained']],
      'renderer eviction alone must not refetch healthy provider data');
    assert.deepEqual(returned.rendered.map(f=>[f.tracks,f.station]),[[2,true]]);
    assert.deepEqual(returned.mapErrors,[]);
    assert.deepEqual(errors,[]);
  }finally{
    const receipt={browser:browser.version(),bundles:{vendor:digest(vendor),labels:digest(labels),worker:digest(worker),recovery:digest(coverage)},
      initial,offscreen,retained,returned,last:await snapshot().catch(()=>null),pageErrors:errors};
    await mkdir('browser-review',{recursive:true});
    await writeFile('browser-review/track-count-view-return.json',JSON.stringify(receipt,null,2)+'\n');
    await context.close();
  }
}finally{try{await browser?.close();}finally{server.close();}}

// Exercise the same visible invariant through the actual Canvas source queue.
await import('./check-canvas-track-count-retained-browser.mjs');
