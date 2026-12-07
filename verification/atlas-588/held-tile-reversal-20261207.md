# Held-tile reversal evidence for #588 (2026-12-07)

Tested main 25c5a9ff3c16e6e1153a50459ef11b980c7594cd, tree fc459466ce436c2e9e99c3fda0b96d56ec651107, Chromium 158.0.8127.0, Node 24.22.3, Playwright 1.64.1, software WebGL. The public app and service worker matched the Git source, and the WebGL reruns used published provider bundles. Synthetic provider requests only; no external tile requests.

WebGL: three short pan reversals in the 320 × 260 MapLibre/track-count fixture. The retained station drew first while all away responses were still held. The renderer removed the obsolete tile, then signalled protocol cancellation 1.4–3.7 ms later; four held provider reads cancelled before release every time. The original centre had no additional fetch after ordinary recovery. This is a targeted renderer/protocol test, not a full-app WebGL track-count parity or performance result.

Canvas: one native mouse reversal per viewport (1024 × 720 and 450 × 800), full app with changed served code injected and provider responses held. Each viewport cancelled the three newly requested signal tiles during the reversal, before the fixture released its responses. No request repeated at return/release; the previously complete count painted again. This is a different kind of provider read from WebGL, so the counts are not a head-to-head benchmark.

The 20 animation frames are an observation window to allow asynchronous worker cancellation, not a timer patch, performance requirement or implied worst-case bound. Still needed: full-app held-read WebGL coverage through the same long/native reversal and overlap cases, variant zoom/detail and physical hardware pacing; all checklist scope remains intact.

## Reproduce

Save the two embedded scripts under scripts/ using their headings as filenames. Use the checked-out tree above with its pinned dependencies and the generated bundles. For published-byte parity, use files from deployment version 20261207-live-tile-demand-1 verified by the hashes below; call them live-app.mjs, live-tile-labels.js, live-track-worker.js and live-track-coverage-recovery.mjs in the checkout root. Run `CHROMIUM_EXECUTABLE=/path/to/chromium ATLAS_TRACK_TEST_LABEL_BUNDLE=live-tile-labels.js ATLAS_TRACK_TEST_WORKER_BUNDLE=live-track-worker.js node scripts/audit-webgl-fast-reversal-20261207.mjs` and `CHROMIUM_EXECUTABLE=/path/to/chromium node scripts/atlas-canvas-held-reversal.mjs` from the checkout root.

## Results

```json
{
  "webgl": [
    {
      "browser": "158.0.8127.0",
      "bundles": {
        "vendor": "d8680fdaa15e2ed5345d3f913612ff4122b64d2a0487ef7175f137741c10018c",
        "labels": "cdc54681f36df8c41e3d6a4c6d08f083019d036c1c11376a1a47b5db1dece8f7",
        "worker": "eccd546be959cc9d78bbf8c6b656f0a8a2cc48b53a857846b71fd31d913dd828",
        "recovery": "21dad287aae53ac463ab7aedc643f402f272296b2b8235cea555f65abb05c4cf"
      },
      "burst": {
        "away": 30.099999994039536,
        "awayFeatures": 0,
        "firstValidMs": 18.5,
        "firstValid": true,
        "inFlightBeforeRelease": 4,
        "burstCancelled": 4,
        "targetRequests": 2,
        "snapshots": [
          18
        ],
        "retainedAfterReturn": [
          {
            "x": 8192,
            "y": 8192,
            "state": "loaded"
          }
        ],
        "abortsBeforeRelease": 4,
        "admissionsBeforeRelease": [
          {
            "url": "atlastracks://14/8217/8192",
            "phase": "burst-away",
            "begin": 1422.7999999970198,
            "aborted": 1456.5,
            "done": 1456.7999999970198
          }
        ],
        "removalsBeforeRelease": [
          {
            "tile": 8217,
            "phase": "burst-return",
            "at": 1454.7999999970198
          }
        ]
      },
      "warmTargetRequests": [
        {
          "path": "/standard_railway_text_stations,standard_railway_grouped_stations,standard_railway_grouped_station_areas,standard_station_entrances,standard_railway_stop_positions,standard_interlocking,standard_interlocking_text/14/8192/8192",
          "phase": "cold",
          "status": 503,
          "stationCenter": true
        },
        {
          "path": "/standard_railway_text_stations,standard_railway_grouped_stations,standard_railway_grouped_station_areas,standard_station_entrances,standard_railway_stop_positions,standard_interlocking,standard_interlocking_text/14/8192/8192",
          "phase": "retained",
          "status": 200,
          "stationCenter": true
        }
      ]
    },
    {
      "browser": "158.0.8127.0",
      "bundles": {
        "vendor": "d8680fdaa15e2ed5345d3f913612ff4122b64d2a0487ef7175f137741c10018c",
        "labels": "cdc54681f36df8c41e3d6a4c6d08f083019d036c1c11376a1a47b5db1dece8f7",
        "worker": "eccd546be959cc9d78bbf8c6b656f0a8a2cc48b53a857846b71fd31d913dd828",
        "recovery": "21dad287aae53ac463ab7aedc643f402f272296b2b8235cea555f65abb05c4cf"
      },
      "burst": {
        "away": 30,
        "awayFeatures": 0,
        "firstValidMs": 19.900000005960464,
        "firstValid": true,
        "inFlightBeforeRelease": 4,
        "burstCancelled": 4,
        "targetRequests": 2,
        "snapshots": [
          19.5
        ],
        "retainedAfterReturn": [
          {
            "x": 8192,
            "y": 8192,
            "state": "loaded"
          }
        ],
        "abortsBeforeRelease": 4,
        "admissionsBeforeRelease": [
          {
            "url": "atlastracks://14/8217/8192",
            "phase": "burst-away",
            "begin": 1357.5,
            "aborted": 1392.5,
            "done": 1392.8999999910593
          }
        ],
        "removalsBeforeRelease": [
          {
            "tile": 8217,
            "phase": "burst-return",
            "at": 1388.7999999970198
          }
        ]
      },
      "warmTargetRequests": [
        {
          "path": "/standard_railway_text_stations,standard_railway_grouped_stations,standard_railway_grouped_station_areas,standard_station_entrances,standard_railway_stop_positions,standard_interlocking,standard_interlocking_text/14/8192/8192",
          "phase": "cold",
          "status": 503,
          "stationCenter": true
        },
        {
          "path": "/standard_railway_text_stations,standard_railway_grouped_stations,standard_railway_grouped_station_areas,standard_station_entrances,standard_railway_stop_positions,standard_interlocking,standard_interlocking_text/14/8192/8192",
          "phase": "retained",
          "status": 200,
          "stationCenter": true
        }
      ]
    },
    {
      "browser": "158.0.8127.0",
      "bundles": {
        "vendor": "d8680fdaa15e2ed5345d3f913612ff4122b64d2a0487ef7175f137741c10018c",
        "labels": "cdc54681f36df8c41e3d6a4c6d08f083019d036c1c11376a1a47b5db1dece8f7",
        "worker": "eccd546be959cc9d78bbf8c6b656f0a8a2cc48b53a857846b71fd31d913dd828",
        "recovery": "21dad287aae53ac463ab7aedc643f402f272296b2b8235cea555f65abb05c4cf"
      },
      "burst": {
        "away": 29.399999991059303,
        "awayFeatures": 0,
        "firstValidMs": 17.900000005960464,
        "firstValid": true,
        "inFlightBeforeRelease": 4,
        "burstCancelled": 4,
        "targetRequests": 2,
        "snapshots": [
          17.600000008940697
        ],
        "retainedAfterReturn": [
          {
            "x": 8192,
            "y": 8192,
            "state": "loaded"
          }
        ],
        "abortsBeforeRelease": 4,
        "admissionsBeforeRelease": [
          {
            "url": "atlastracks://14/8217/8192",
            "phase": "burst-away",
            "begin": 1455.7999999970198,
            "aborted": 1488.1000000089407,
            "done": 1488.2999999970198
          }
        ],
        "removalsBeforeRelease": [
          {
            "tile": 8217,
            "phase": "burst-return",
            "at": 1486.9000000059605
          }
        ]
      },
      "warmTargetRequests": [
        {
          "path": "/standard_railway_text_stations,standard_railway_grouped_stations,standard_railway_grouped_station_areas,standard_station_entrances,standard_railway_stop_positions,standard_interlocking,standard_interlocking_text/14/8192/8192",
          "phase": "cold",
          "status": 503,
          "stationCenter": true
        },
        {
          "path": "/standard_railway_text_stations,standard_railway_grouped_stations,standard_railway_grouped_station_areas,standard_station_entrances,standard_railway_stop_positions,standard_interlocking,standard_interlocking_text/14/8192/8192",
          "phase": "retained",
          "status": 200,
          "stationCenter": true
        }
      ]
    }
  ],
  "canvas": [
    {
      "width": 1024,
      "height": 720,
      "heldBeforeRelease": [
        "/railway_signals/14/8190/8191",
        "/railway_signals/14/8190/8192",
        "/railway_signals/14/8190/8193"
      ],
      "abortedBeforeRelease": [
        {
          "path": "/railway_signals/14/8190/8191",
          "phase": "fast-back",
          "cause": "net::ERR_ABORTED"
        },
        {
          "path": "/railway_signals/14/8190/8192",
          "phase": "fast-back",
          "cause": "net::ERR_ABORTED"
        },
        {
          "path": "/railway_signals/14/8190/8193",
          "phase": "fast-back",
          "cause": "net::ERR_ABORTED"
        }
      ],
      "fastCounts": {
        "fast-away": {
          "halo": 0,
          "primary": 3
        },
        "fast-back": {
          "halo": 0,
          "primary": 0
        },
        "fast-release": {
          "halo": 0,
          "primary": 0
        }
      },
      "fastFrame": {
        "labels": 1,
        "frameDeltas": [
          16.5,
          16.7,
          17,
          16.6,
          16.5,
          16.7,
          16.6,
          16.9,
          16.7,
          16.4,
          16.8,
          16.9,
          16.6,
          16.6,
          17,
          16,
          16.8
        ]
      },
      "errors": []
    },
    {
      "width": 450,
      "height": 800,
      "heldBeforeRelease": [
        "/railway_signals/14/8191/8191",
        "/railway_signals/14/8191/8192",
        "/railway_signals/14/8191/8193"
      ],
      "abortedBeforeRelease": [
        {
          "path": "/railway_signals/14/8191/8191",
          "phase": "fast-back",
          "cause": "net::ERR_ABORTED"
        },
        {
          "path": "/railway_signals/14/8191/8192",
          "phase": "fast-back",
          "cause": "net::ERR_ABORTED"
        },
        {
          "path": "/railway_signals/14/8191/8193",
          "phase": "fast-back",
          "cause": "net::ERR_ABORTED"
        }
      ],
      "fastCounts": {
        "fast-away": {
          "halo": 0,
          "primary": 3
        },
        "fast-back": {
          "halo": 0,
          "primary": 0
        },
        "fast-release": {
          "halo": 0,
          "primary": 0
        }
      },
      "fastFrame": {
        "labels": 1,
        "frameDeltas": [
          16.2,
          16.8,
          16.8,
          16.1,
          21.5,
          12,
          17,
          16.6,
          16.4,
          16.9,
          16.5,
          20.3,
          13.5,
          16.7,
          16.4,
          16.8,
          17.2
        ]
      },
      "errors": []
    }
  ],
  "servedFiles": {
    "live-app.mjs": "64f8e289379db9d32864fd2b02a69ba1a16a5e42f08d1f6020d318371d357d7b",
    "live-maplibre-gl-5.24.0-atlas.5.js": "d8680fdaa15e2ed5345d3f913612ff4122b64d2a0487ef7175f137741c10018c",
    "live-sw.js": "aea23a09f4ecf5333d3898ab23a31a80f17df3c8186b9b62561c3daa59687750",
    "live-tile-labels.js": "cdc54681f36df8c41e3d6a4c6d08f083019d036c1c11376a1a47b5db1dece8f7",
    "live-track-coverage-recovery.mjs": "21dad287aae53ac463ab7aedc643f402f272296b2b8235cea555f65abb05c4cf",
    "live-track-worker.js": "eccd546be959cc9d78bbf8c6b656f0a8a2cc48b53a857846b71fd31d913dd828"
  }
}
```

## audit-webgl-fast-reversal-20261207.mjs

```js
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
const worker=await readFile(process.env.ATLAS_TRACK_TEST_WORKER_BUNDLE||'styles/vendor/track-worker.js');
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
    const jobs=[], requests=[], mapErrors=[], refreshes=[], admissions=[], rendererRemovals=[];
    let phase='cold',map, time=0, releaseBurst, burstCancelled=0; const burstGate=new Promise(resolve=>{releaseBurst=resolve;});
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
      if(phase==='burst-away'){
        await Promise.race([burstGate,new Promise((_,reject)=>{signal.addEventListener('abort',()=>{burstCancelled++;reject(signal.reason);},{once:true});})]);
        signal.throwIfAborted();
      }

      return new Response(status===200&&snapshot(p)?new Uint8Array(rail?rails:stations):null,{status});
    };
    maplibregl.setWorkerCount(1);
    const register=(name,handler)=>maplibregl.addProtocol(name,
      name==='atlastracks'?async (p,c)=>{
      const row={url:p.url,phase,begin:performance.now()};
      jobs.push({url:p.url,phase});admissions.push(row);
      c.signal.addEventListener('abort',()=>row.aborted=performance.now(),{once:true});
      try{return await handler(p,c);}finally{row.done=performance.now();}
    }:handler);
    const add={addProtocol:recovery.forward(register)};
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
      refreshes:refreshes.slice(),

      rendered:map.getLayer('counts')?map.queryRenderedFeatures({layers:['counts']}).map(feature=>feature.properties):[],
      targetJobs:jobs.filter(job=>job.url==='atlastracks://14/8192/8192'),
      targetRequests:requests.filter(request=>request.stationCenter),
      totalRequests:requests.length,mapErrors:[...mapErrors],
    });
    window.countFixture={state,async burst(){
    const mgr=map.style.tileManagers.trackCounts;
    const source=mgr.getSource(), abortTile=source.abortTile.bind(source);
    source.abortTile=tile=>{rendererRemovals.push({tile:tile.tileID.canonical.x,phase,at:performance.now()});return abortTile(tile);};
    const live=()=>mgr._inViewTiles.getAllIds().map(id=>{const t=mgr._inViewTiles.getTileById(id);return {x:t.tileID.canonical.x,y:t.tileID.canonical.y,state:t.state};});
      const started=performance.now(), snapshots=[];
      phase='burst-away'; map.jumpTo({center:center(8217)});
      const deadline=performance.now()+7000;
      while(!requests.some(r=>r.phase==='burst-away')&&performance.now()<deadline)
        await new Promise(requestAnimationFrame);
      const away=performance.now()-started;
      const awayFeatures=state().rendered.length;
      const returnedAt=performance.now();
      phase='burst-return'; map.jumpTo({center:center(8192)});
      while(!state().rendered.some(f=>f.station)&&performance.now()<deadline){
        await new Promise(requestAnimationFrame); snapshots.push(performance.now()-returnedAt);
      }
      const firstValid=state().rendered.some(f=>f.station);
      const firstValidMs=performance.now()-returnedAt;
      const retainedAfterReturn=live();
      for(let i=0;i<20;i++) await new Promise(requestAnimationFrame);
      const abortsBeforeRelease=burstCancelled, admissionsBeforeRelease=admissions.filter(a=>a.phase==='burst-away').map(a=>({...a}));
      const removalsBeforeRelease=rendererRemovals.filter(a=>a.phase==='burst-return');
      const inFlightBeforeRelease=requests.filter(r=>r.phase==='burst-away').length;
      releaseBurst(); await new Promise(r=>setTimeout(r,70));
      return {away,awayFeatures,firstValidMs,firstValid,inFlightBeforeRelease,burstCancelled,
        targetRequests:state().targetRequests.length,snapshots,retainedAfterReturn,abortsBeforeRelease,admissionsBeforeRelease,removalsBeforeRelease};
    },phase(value){phase=value;if(value==='retained')time=5001;},async pan(x){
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
  let initial, retained, returned, offscreen, browserBurst;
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
    browserBurst=await page.evaluate(()=>window.countFixture.burst());
    assert.ok(browserBurst.inFlightBeforeRelease>0,'genuinely new viewport needs held provider requests');
    assert.equal(browserBurst.awayFeatures,0,'original labels are not displayed offscreen');
    assert.ok(browserBurst.firstValid,'return paints the retained station while away reads are still held');
    assert.equal(browserBurst.targetRequests,2,'rapid return does not reload healthy original station bytes');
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
      initial,offscreen,retained,returned,browserBurst,last:await snapshot().catch(()=>null),pageErrors:errors};
    await mkdir('browser-review',{recursive:true});
    await writeFile('browser-review/webgl-fast-reversal-20261207.json',JSON.stringify(receipt,null,2)+'\n');
    await context.close();
  }
}finally{try{await browser?.close();}finally{server.close();}}
```

## atlas-canvas-held-reversal.mjs

```js
// Full application, real Canvas gesture lifecycle, synthetic providers only.
import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import geojsonvt from 'geojson-vt';
import {launchBrowser} from './browser.mjs';
import {createPreviewServer} from './serve.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
const server=createPreviewServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port+'/';
const point=(x,y)=>[x,y], feature=(type,coordinates,properties)=>({type:'Feature',geometry:{type,coordinates},properties});
const tile=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:18,extent:4096,buffer:64});
const station=[.011,-.011], rails=Array.from({length:2},(_,i)=>feature('LineString',[point(-.2,-.011+i*.00004),point(.4,-.011+i*.00004)],{osm_id:i+487,feature:'rail',railway:'rail',state:'present',usage:'main'}));
const vector={
 railway_line_high:tile(rails),
 standard_railway_text_stations:tile([feature('Point',station,{osm_id:542,feature:'station',railway:'station',state:'present',station:'train',station_size:'large',name:'MotionStop'})]),
 standard_railway_grouped_station_areas:tile([feature('Polygon',[[[.01,-.012],[.012,-.012],[.012,-.010],[.01,-.010],[.01,-.012]]],{osm_id:630})])
};
const browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
const out=[];
try {
 for(const [width,height] of [[1024,720],[450,800]]){
  const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,reducedMotion:'reduce',serviceWorkers:'block'});
  const phase={name:'cold'}, reads=[], errors=[], failed=[], held=[];
  let release;
  const hold=new Promise(resolve=>release=resolve);
  await installEmptyMapProviders(ctx,base);
  await ctx.route('https://openrailwaymap.app/**',async route=>{
   const path=new URL(route.request().url()).pathname;
   if(/\/\d+\/\d+\/\d+$/.test(path))reads.push({phase:phase.name,path,group:path.includes('standard_railway_grouped_station_areas')});
   if(phase.name==='fast-away'&&/\/\d+\/\d+\/\d+$/.test(path)){held.push(path);await hold;}
   try{return await route.fulfill(ormVectorFixture(path,vector,undefined,{emptyLayers:true})??{status:404,body:''});}
   catch(error){ if(!held.includes(path))throw error; }

  });
  for (const path of ['vendor/tile-labels.js','vendor/track-worker.js','app.mjs','track-coverage-recovery.mjs']) {
   const body=await readFile('live-'+path.split('/').at(-1));
   await ctx.route(url=>url.origin===new URL(base).origin&&url.pathname==='/'+path, route=>route.fulfill({status:200,contentType:'text/javascript',body}));
  }
  await ctx.addInitScript(()=>{
   localStorage.setItem('atlas_disable_webgl','1');
   const p=CanvasRenderingContext2D.prototype,f=p.fillText,clear=p.clearRect;
   window.motionLabels=0;window.motionTextInFrame=0;window.motionFrames=[];
   p.clearRect=function(...args){if(this.canvas.matches('canvas.atlas-flat-preview')){window.motionTextInFrame=0;if(window.markMotion)window.motionFrames.push(performance.now());}return clear.apply(this,args);};
   p.fillText=function(s,...args){if(this.canvas.matches('canvas.atlas-flat-preview')&&s==='2'){window.motionLabels++;window.motionTextInFrame++;}return f.call(this,s,...args);};
  });
  const page=await ctx.newPage();
  page.on('requestfailed',r=>{const u=new URL(r.url());if(u.hostname==='openrailwaymap.app')failed.push({path:u.pathname,phase:phase.name,cause:r.failure()?.errorText});});
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'?background=plain&mode=infrastructure&language=en&relief=0&trackCounts=1&detail=0&stations=0&names=0&transport=0&destinations=0&constraints=0#14/-.011/.011',{waitUntil:'domcontentloaded'});
  const canvas=page.locator('canvas.atlas-flat-preview');
  await canvas.waitFor({timeout:20000});
  await page.waitForFunction(()=>window.motionTextInFrame>0,null,{timeout:10000});
  const coldText=await page.evaluate(()=>window.motionLabels);
  const from=await page.locator('#map').getAttribute('data-flat-center');
  const [sx,ex,sy]=await canvas.evaluate(el=>{
    const r=el.getBoundingClientRect();let best=null;
    for(const fy of [.38,.45,.53,.62,.70]) {
      const y=Math.round(r.top+r.height*fy),xs=[];
      for(let i=2;i<=18;i++){
        const x=Math.round(r.left+r.width*i/20);
        if(document.elementFromPoint(x,y)===el)xs.push(x);
      }
      if(xs.length>1&&(!best||xs.at(-1)-xs[0]>best[0]-best[1]))best=[xs.at(-1),xs[0],y];
    }
    if(!best||best[0]-best[1]<r.width*.45)throw Error('Could not find two unobstructed native map drag points');
    return best;
  });
  await page.waitForTimeout(300);
  phase.name='drag';await page.evaluate(()=>{window.markMotion=true;});
  await page.mouse.move(sx,sy);await page.mouse.down();await page.mouse.move(ex,sy,{steps:26});await page.evaluate(()=>{window.markMotion=false;});await page.waitForTimeout(240);
  const freshGroups=()=>reads.filter(x=>x.phase==='drag'&&x.group).length;
  assert.equal(freshGroups(),0,width+'px: new auxiliary station-halo reads must wait for Canvas drag release');
  assert.ok(reads.some(x=>x.phase==='drag'&&x.path.startsWith('/railway_signals/')),
    width+'px: ordinary map requests must continue during a drag');
  phase.name='after drag';await page.mouse.up();
  await page.waitForTimeout(600);
  assert.ok(reads.some(x=>x.phase==='after drag'&&x.group),
    width+'px: viewport release must resume newly demanded auxiliary reads');
  const panned=await page.locator('#map').getAttribute('data-flat-center');assert.notEqual(panned,from);
  phase.name='return';await page.mouse.move(ex,sy);await page.mouse.down();await page.mouse.move(sx,sy,{steps:26});await page.mouse.up();
  await page.waitForFunction(()=>window.motionTextInFrame>0,null,{timeout:6000});
  await page.waitForTimeout(500);
  const finalCounts=await page.evaluate(()=>({total:window.motionLabels,inFrame:window.motionTextInFrame,frameDeltas:window.motionFrames.slice(1).map((t,i)=>+(t-window.motionFrames[i]).toFixed(2))}));
  const end=await page.locator('#map').getAttribute('data-flat-center');
  assert.ok(end.split(',').every((v,i)=>Math.abs(Number(v)-Number(from.split(',')[i]))<1e-5));
  assert.ok(finalCounts.inFrame>0);assert.deepEqual(errors,[]);
  const counts=Object.fromEntries(Object.entries(Object.groupBy(reads,r=>r.phase)).map(([k,a])=>[k,{derivedGroups:a.filter(x=>x.group).length,other:a.filter(x=>!x.group).length}]));
  assert.ok(!reads.some(x=>x.phase==='return'&&x.group),
    width+'px: warm return must not re-fetch an already complete station halo');
  // Same input gesture reverses direction without release. The farther
  // excursion is cold, unlike the ordinary pan-and-return above.
  phase.name='fast-away';
  const distance=Math.abs(sx-ex), far=Math.round(Math.min(width-14,sx+distance*.48));
  await page.evaluate(()=>{window.motionFrames=[];window.markMotion=true;});
  await page.mouse.move(ex,sy); await page.mouse.down();
  await page.mouse.move(far,sy,{steps:11});
  for(let i=0;i<24&&!held.length;i++)await page.evaluate(()=>new Promise(requestAnimationFrame));
  assert.ok(held.length>0,'provider actually began unseen work before reversing');
  const fastAway=await page.locator('#map').getAttribute('data-flat-center');
  phase.name='fast-back';
  await page.mouse.move(ex,sy,{steps:7});
  const fastBack=await page.locator('#map').getAttribute('data-flat-center');
  phase.name='fast-release'; await page.mouse.up();
  await page.evaluate(()=>{window.markMotion=false;});
  await page.waitForFunction(()=>window.motionTextInFrame>0,null,{timeout:6000});
  const fastEnd=await page.locator('#map').getAttribute('data-flat-center');
  const fastFrame=await page.evaluate(()=>({labels:window.motionTextInFrame,frameDeltas:window.motionFrames.slice(1).map((t,i)=>+(t-window.motionFrames[i]).toFixed(2))}));
  assert.notEqual(fastAway,end,'same-gesture reversal must actually leave the original viewport');
  assert.ok(fastEnd.split(',').every((v,i)=>Math.abs(Number(v)-Number(end.split(',')[i]))<1e-5),'same-gesture return restores the original camera');
  assert.ok(!reads.some(x=>x.group&&x.phase.startsWith('fast-')),'cold mid-gesture halo must stay out and complete original halo must be retained on return');
  assert.ok(reads.some(x=>!x.group&&x.phase==='fast-away'),'opposite excursion must request genuinely unseen primary tiles');
  assert.ok(fastFrame.labels>0,'completed track count still paints after an interrupted drag');
  assert.deepEqual(errors,[]);
  const fastCounts=Object.fromEntries(['fast-away','fast-back','fast-release'].map(label=>[label,
    {halo:reads.filter(x=>x.phase===label&&x.group).length,primary:reads.filter(x=>x.phase===label&&!x.group).length}]));
  await page.evaluate(async()=>{for(let i=0;i<20;i++)await new Promise(requestAnimationFrame);});
  const heldBeforeRelease=[...held];
  const abortedBeforeRelease=failed.filter(r=>heldBeforeRelease.includes(r.path));
  release();
  out.push({heldBeforeRelease,abortedBeforeRelease,width,height,counts,coldText,finalCounts,errors,from,panned,end,fastAway,fastBack,fastEnd,fastFrame,fastCounts,reads});
  await ctx.close();
 }
 console.log(JSON.stringify(out.map(({reads,...r})=>r),null,2));
 await mkdir('browser-review',{recursive:true});
 await writeFile('browser-review/canvas-held-reversal-20261207.json',JSON.stringify(out,null,2)+'\n');
} finally {await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
```

## Full-app WebGL follow-through

Matched the Canvas native mouse reversal and provider gate at both viewport sizes. All three genuinely unseen signal reads aborted during reversal before responses were released, and no reads repeated on return/release. The station badge with tracks=2 was rendered at cold startup and on return in both sizes. The previous trace queried only `infrastructure-track-count`, which intentionally excludes station counts. The actual checked layer is `infrastructure-station-tracks`; the earlier zero did not demonstrate a collision or missing symbol. No production change. These cases still do not cover mixed overlap at zoom/detail thresholds or hardware frame pacing.

```json
[
  {
    "width": 1024,
    "height": 720,
    "heldBeforeRelease": [
      "/railway_signals/14/8190/8192",
      "/railway_signals/14/8190/8193",
      "/railway_signals/14/8190/8191"
    ],
    "abortedBeforeRelease": [
      {
        "path": "/railway_signals/14/8190/8192",
        "phase": "fast-back",
        "cause": "net::ERR_ABORTED"
      },
      {
        "path": "/railway_signals/14/8190/8193",
        "phase": "fast-back",
        "cause": "net::ERR_ABORTED"
      },
      {
        "path": "/railway_signals/14/8190/8191",
        "phase": "fast-back",
        "cause": "net::ERR_ABORTED"
      }
    ],
    "coldText": 1,
    "fastCounts": {
      "fast-away": {
        "halo": 0,
        "primary": 3
      },
      "fast-back": {
        "halo": 0,
        "primary": 0
      },
      "fast-release": {
        "halo": 0,
        "primary": 0
      }
    },
    "fastFrame": {
      "labels": 1,
      "visible": 6,
      "frameDeltas": [
        18.8,
        12.6,
        16.5,
        18.5,
        17.5,
        24.2,
        10.5,
        14.8,
        16.8,
        15,
        16.7,
        16.5,
        16.3,
        16.9,
        16.5,
        18.2,
        17,
        17.8,
        14.5,
        19.2
      ]
    },
    "errors": []
  },
  {
    "width": 450,
    "height": 800,
    "heldBeforeRelease": [
      "/railway_signals/14/8191/8192",
      "/railway_signals/14/8191/8193",
      "/railway_signals/14/8191/8191"
    ],
    "abortedBeforeRelease": [
      {
        "path": "/railway_signals/14/8191/8192",
        "phase": "fast-back",
        "cause": "net::ERR_ABORTED"
      },
      {
        "path": "/railway_signals/14/8191/8193",
        "phase": "fast-back",
        "cause": "net::ERR_ABORTED"
      },
      {
        "path": "/railway_signals/14/8191/8191",
        "phase": "fast-back",
        "cause": "net::ERR_ABORTED"
      }
    ],
    "coldText": 1,
    "fastCounts": {
      "fast-away": {
        "halo": 0,
        "primary": 3
      },
      "fast-back": {
        "halo": 0,
        "primary": 0
      },
      "fast-release": {
        "halo": 0,
        "primary": 0
      }
    },
    "fastFrame": {
      "labels": 1,
      "visible": 2,
      "frameDeltas": [
        17.7,
        15.6,
        16.2,
        16.1,
        17.6,
        15.8,
        16.8,
        16.8,
        16.7,
        16.8,
        16.3,
        17.3,
        15.9,
        16.9,
        16.6,
        17.1,
        15.9,
        17.9
      ]
    },
    "errors": []
  }
]
```

### atlas-webgl-held-full-app.mjs

Save to scripts/ and run `CHROMIUM_EXECUTABLE=/path/to/chromium node scripts/atlas-webgl-held-full-app.mjs` with the same published asset fixtures.

```js
// Full application, real Canvas gesture lifecycle, synthetic providers only.
import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import geojsonvt from 'geojson-vt';
import {launchBrowser} from './browser.mjs';
import {createPreviewServer} from './serve.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';
import {ormVectorFixture} from './orm-vector-fixture.mjs';
const server=createPreviewServer();
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port+'/';
const point=(x,y)=>[x,y], feature=(type,coordinates,properties)=>({type:'Feature',geometry:{type,coordinates},properties});
const tile=features=>geojsonvt({type:'FeatureCollection',features},{maxZoom:18,extent:4096,buffer:64});
const station=[.011,-.011], rails=Array.from({length:2},(_,i)=>feature('LineString',[point(-.2,-.011+i*.00004),point(.4,-.011+i*.00004)],{osm_id:i+487,feature:'rail',railway:'rail',state:'present',usage:'main'}));
const vector={
 railway_line_high:tile(rails),
 standard_railway_text_stations:tile([feature('Point',station,{osm_id:542,feature:'station',railway:'station',state:'present',station:'train',station_size:'large',name:'MotionStop'})]),
 standard_railway_grouped_station_areas:tile([feature('Polygon',[[[.01,-.012],[.012,-.012],[.012,-.010],[.01,-.010],[.01,-.012]]],{osm_id:630})])
};
const browser=await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
const out=[];
try {
 for(const [width,height] of [[1024,720],[450,800]]){
  const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,reducedMotion:'reduce',serviceWorkers:'block'});
  const phase={name:'cold'}, reads=[], errors=[], failed=[], held=[];
  let release;
  const hold=new Promise(resolve=>release=resolve);
  await installEmptyMapProviders(ctx,base);
  await ctx.route('https://openrailwaymap.app/**',async route=>{
   const path=new URL(route.request().url()).pathname;
   if(/\/\d+\/\d+\/\d+$/.test(path))reads.push({phase:phase.name,path,group:path.includes('standard_railway_grouped_station_areas')});
   if(phase.name==='fast-away'&&/\/\d+\/\d+\/\d+$/.test(path)){held.push(path);await hold;}
   try{return await route.fulfill(ormVectorFixture(path,vector,undefined,{emptyLayers:true})??{status:404,body:''});}
   catch(error){ if(!held.includes(path))throw error; }

  });
  for (const path of ['vendor/tile-labels.js','vendor/track-worker.js','app.mjs','track-coverage-recovery.mjs']) {
   const body=await readFile('live-'+path.split('/').at(-1));
   await ctx.route(url=>url.origin===new URL(base).origin&&url.pathname==='/'+path, route=>route.fulfill({status:200,contentType:'text/javascript',body}));
  }
  await ctx.addInitScript(()=>localStorage.setItem('atlas_disable_webgl','0'));
  const page=await ctx.newPage();
  page.on('requestfailed',r=>{const u=new URL(r.url());if(u.hostname==='openrailwaymap.app')failed.push({path:u.pathname,phase:phase.name,cause:r.failure()?.errorText});});
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'?background=plain&mode=infrastructure&language=en&relief=0&trackCounts=1&detail=0&stations=0&names=0&transport=0&destinations=0&constraints=0#14/-.011/.011',{waitUntil:'domcontentloaded'});
  const canvas=page.locator('canvas.maplibregl-canvas');
  await canvas.waitFor({timeout:20000});
  await page.evaluate(async()=>{
    window.fixtureMap=(await import(document.querySelector('script[type="module"]').src)).map;
    const map=window.fixtureMap;
    window.motionFrames=[];window.motionLabels=0;window.motionTextInFrame=0;
    window.readVisible=()=>map.getLayer('infrastructure-tracks')?map.queryRenderedFeatures({layers:['infrastructure-tracks']}).length:0;
    window.readCounts=()=>map.queryRenderedFeatures({layers:['infrastructure-station-tracks'].filter(id=>map.getLayer(id))}).filter(f=>f.properties.station===true&&Number(f.properties.tracks)===2).length;
    map.on('render',()=>{if(window.markMotion)window.motionFrames.push(performance.now());});
    map.dragPan.disable();map.dragPan.enable({linearity:0});
  });
  const center=()=>page.evaluate(()=>{const p=window.fixtureMap.getCenter();return [p.lng,p.lat].join(',');});
  await page.waitForFunction(()=>window.readVisible()>0,null,{timeout:15000});
  await page.waitForFunction(()=>window.readCounts()>0,null,{timeout:9000});
  const coldText=await page.evaluate(()=>window.readCounts());
  const from=await center();
  const [sx,ex,sy]=await canvas.evaluate(el=>{
    const r=el.getBoundingClientRect();let best=null;
    for(const fy of [.38,.45,.53,.62,.70]) {
      const y=Math.round(r.top+r.height*fy),xs=[];
      for(let i=2;i<=18;i++){
        const x=Math.round(r.left+r.width*i/20);
        if(document.elementFromPoint(x,y)===el)xs.push(x);
      }
      if(xs.length>1&&(!best||xs.at(-1)-xs[0]>best[0]-best[1]))best=[xs.at(-1),xs[0],y];
    }
    if(!best||best[0]-best[1]<r.width*.45)throw Error('Could not find two unobstructed native map drag points');
    return best;
  });
  await page.waitForTimeout(300);
  phase.name='drag';await page.evaluate(()=>{window.markMotion=true;});
  await page.mouse.move(sx,sy);await page.mouse.down();await page.mouse.move(ex,sy,{steps:26});await page.evaluate(()=>{window.markMotion=false;});await page.waitForTimeout(240);
  const freshGroups=()=>reads.filter(x=>x.phase==='drag'&&x.group).length;
  const duringMotionHalo=freshGroups();

  phase.name='after drag';await page.mouse.up();
  await page.waitForTimeout(600);

  const panned=await center();assert.notEqual(panned,from);
  phase.name='return';await page.mouse.move(ex,sy);await page.mouse.down();await page.mouse.move(sx,sy,{steps:26});await page.mouse.up();
  await page.waitForFunction(()=>window.readVisible()>0,null,{timeout:6000});
  await page.waitForTimeout(500);
  const finalCounts=await page.evaluate(()=>({total:window.readCounts(),inFrame:window.readVisible(),frameDeltas:window.motionFrames.slice(1).map((t,i)=>+(t-window.motionFrames[i]).toFixed(2))}));
  const end=await center();
  assert.ok(end.split(',').every((v,i)=>Math.abs(Number(v)-Number(from.split(',')[i]))<3e-4));
  assert.ok(finalCounts.inFrame>0);assert.deepEqual(errors,[]);
  const counts=Object.fromEntries(Object.entries(Object.groupBy(reads,r=>r.phase)).map(([k,a])=>[k,{derivedGroups:a.filter(x=>x.group).length,other:a.filter(x=>!x.group).length}]));

  // Same input gesture reverses direction without release. The farther
  // excursion is cold, unlike the ordinary pan-and-return above.
  phase.name='fast-away';
  const distance=Math.abs(sx-ex), far=Math.round(Math.min(width-14,sx+distance*.48));
  await page.evaluate(()=>{window.motionFrames=[];window.markMotion=true;});
  await page.mouse.move(ex,sy); await page.mouse.down();
  await page.mouse.move(far,sy,{steps:11});
  for(let i=0;i<24&&!held.length;i++)await page.evaluate(()=>new Promise(requestAnimationFrame));
  assert.ok(held.length>0,'provider actually began unseen work before reversing');
  const fastAway=await center();
  phase.name='fast-back';
  await page.mouse.move(ex,sy,{steps:7});
  const fastBack=await center();
  phase.name='fast-release'; await page.mouse.up();
  await page.evaluate(()=>{window.markMotion=false;});
  await page.waitForFunction(()=>window.readVisible()>0,null,{timeout:6000});
  const fastEnd=await center();
  const fastFrame=await page.evaluate(()=>({labels:window.readCounts(),visible:window.readVisible(),frameDeltas:window.motionFrames.slice(1).map((t,i)=>+(t-window.motionFrames[i]).toFixed(2))}));
  assert.notEqual(fastAway,end,'same-gesture reversal must actually leave the original viewport');
  assert.ok(fastEnd.split(',').every((v,i)=>Math.abs(Number(v)-Number(end.split(',')[i]))<3e-4),'same-gesture return restores the original camera');

  assert.ok(reads.some(x=>!x.group&&x.phase==='fast-away'),'opposite excursion must request genuinely unseen primary tiles');
  assert.ok(fastFrame.visible>0,'primary rail still paints after an interrupted drag');
  assert.deepEqual(errors,[]);
  const fastCounts=Object.fromEntries(['fast-away','fast-back','fast-release'].map(label=>[label,
    {halo:reads.filter(x=>x.phase===label&&x.group).length,primary:reads.filter(x=>x.phase===label&&!x.group).length}]));
  await page.evaluate(async()=>{for(let i=0;i<20;i++)await new Promise(requestAnimationFrame);});
  const heldBeforeRelease=[...held];
  const abortedBeforeRelease=failed.filter(r=>heldBeforeRelease.includes(r.path));
  assert.ok(fastFrame.labels>0,'the two-track station badge paints on the warm return');
  assert.ok(heldBeforeRelease.every(path=>abortedBeforeRelease.some(e=>e.path===path&&e.cause==='net::ERR_ABORTED')),'obsolete browser reads abort without releasing fixture responses');
  assert.equal(fastCounts['fast-back'].primary+fastCounts['fast-release'].primary,0,'no duplicate reads on warm return');
  release();
  out.push({heldBeforeRelease,abortedBeforeRelease,width,height,counts,coldText,finalCounts,errors,duringMotionHalo,from,panned,end,fastAway,fastBack,fastEnd,fastFrame,fastCounts,reads});
  await ctx.close();
 }
 console.log(JSON.stringify(out.map(({reads,...r})=>r),null,2));
 await mkdir('browser-review',{recursive:true});
 await writeFile('browser-review/webgl-held-full-app-20261207.json',JSON.stringify(out,null,2)+'\n');
} finally {await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
```
